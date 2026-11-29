import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateConnectQuote,calculateActualSplit,captureAgainstAuthorization,toCents,fromCents,COMMISSION_BPS,POLICY_VERSION} from '../src/stripeConnectQuote.js';
import {sandboxEnabled,requireSandbox,verifiedIdentity,PaymentAccessError,safeId} from '../server/stripe/security.js';
const rates={processingRateBps:360,processingFixedCents:300,processingTaxBps:1600,connectEstimatedFeeCents:0};

test('Mauricio conserva 10% del total cobrado y Stripe se descuenta del conductor',()=>{
  assert.equal(COMMISSION_BPS,1000);
  const split=calculateActualSplit({totalCents:10000,stripeFeeCents:824});
  assert.equal(split.commissionCents,1000);
  assert.equal(split.stripeFeeCents,824);
  assert.equal(split.driverCents,8176);
  assert.equal(split.totalCents,10000);
  assert.equal(split.totalCents,split.commissionCents+split.stripeFeeCents+split.driverCents);
  assert.equal(split.version,POLICY_VERSION);
});
test('un importe final de 100 no añade costos al cliente y no promete fee definitivo',()=>{
  const quote=calculateConnectQuote({baseFareCents:10000,...rates});
  assert.equal(quote.totalCents,10000);
  assert.equal(quote.commissionCents,1000);
  assert.equal(quote.driverCents+quote.commissionCents+quote.estimatedProcessingCents,10000);
  assert.equal(quote.driverIsEstimated,true);
  assert.equal(quote.settlementMode,'separate_charges_and_transfers');
  assert.equal(quote.applicationFeeCents,undefined);
});
test('comisión se aplica sobre el cobro real incluso si la captura es menor',()=>{
  const authorized=calculateConnectQuote({baseFareCents:30000,...rates});
  const final=captureAgainstAuthorization({
    authorizedTotalCents:authorized.totalCents,finalBaseFareCents:25000,pricing:rates
  });
  assert.equal(final.allowed,true);
  assert.equal(final.amountToCaptureCents,25000);
  assert.equal(final.commissionCents,2500);
  const actual=calculateActualSplit({totalCents:final.amountToCaptureCents,stripeFeeCents:1300});
  assert.equal(actual.commissionCents,2500);
  assert.equal(actual.driverCents,21200);
});
test('nunca se captura más de lo autorizado',()=>{
  const result=captureAgainstAuthorization({
    authorizedTotalCents:15000,finalBaseFareCents:18000,pricing:rates
  });
  assert.equal(result.allowed,false);
  assert.equal(result.reason,'final_fare_exceeds_authorization');
});
test('repartos con centavos conservan exactitud contable',()=>{
  for(const totalCents of [1299,10111,60000,999900]){
    const split=calculateActualSplit({totalCents,stripeFeeCents:300});
    assert.equal(split.driverCents+split.commissionCents+split.stripeFeeCents,totalCents);
    assert.equal(split.commissionCents,Math.round(totalCents/10));
  }
});
test('fee distinto de Stripe reduce solo lo recibido por conductor',()=>{
  const a=calculateActualSplit({totalCents:10000,stripeFeeCents:600});
  const b=calculateActualSplit({totalCents:10000,stripeFeeCents:824});
  assert.equal(a.commissionCents,1000);
  assert.equal(b.commissionCents,1000);
  assert.equal(a.driverCents-b.driverCents,224);
});
test('cargos tan altos que no dejan fondos para el conductor se bloquean',()=>{
  assert.throws(()=>calculateActualSplit({totalCents:10000,stripeFeeCents:9000}));
  assert.throws(()=>calculateConnectQuote({baseFareCents:1000,...rates,
    connectEstimatedFeeCents:1000}));
});
test('rechaza montos inválidos, monedas distintas y valores fraccionarios en centavos',()=>{
  assert.throws(()=>calculateActualSplit({totalCents:1000.01,stripeFeeCents:80}));
  assert.throws(()=>calculateActualSplit({totalCents:1000,stripeFeeCents:-1}));
  assert.throws(()=>calculateActualSplit({totalCents:1000,stripeFeeCents:80,currency:'usd'}));
  assert.throws(()=>calculateConnectQuote({baseFareCents:1000,...rates,processingRateBps:999999}));
});
test('conversiones MXN a centavos',()=>{
  assert.equal(toCents(199.995),20000);
  assert.equal(fromCents(20000),200);
});
test('módulos financieros sólo en preview y con sk_test',()=>{
  assert.equal(sandboxEnabled({STRIPE_CONNECT_SANDBOX_ENABLED:'true',VERCEL_ENV:'production',STRIPE_SECRET_KEY:'sk_test_dummy'}),false);
  assert.equal(sandboxEnabled({STRIPE_CONNECT_SANDBOX_ENABLED:'true',VERCEL_ENV:'preview',STRIPE_SECRET_KEY:'sk_live_dummy'}),false);
  assert.equal(sandboxEnabled({STRIPE_CONNECT_SANDBOX_ENABLED:'false',VERCEL_ENV:'preview',STRIPE_SECRET_KEY:'sk_test_dummy'}),false);
  assert.equal(sandboxEnabled({STRIPE_CONNECT_SANDBOX_ENABLED:'true',VERCEL_ENV:'preview',STRIPE_SECRET_KEY:'sk_test_dummy'}),true);
});
test('sin clave de prueba production sigue bloqueada',()=>{
  const old={...process.env};
  try{
    process.env.VERCEL_ENV='production';
    process.env.STRIPE_CONNECT_SANDBOX_ENABLED='true';
    process.env.STRIPE_SECRET_KEY='sk_live_dummy';
    assert.throws(()=>requireSandbox(),e=>e instanceof PaymentAccessError&&e.status===423);
  }finally{
    for(const key of ['VERCEL_ENV','STRIPE_CONNECT_SANDBOX_ENABLED','STRIPE_SECRET_KEY']){
      if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];
    }
  }
});
test('no acepta sesiones heredadas para operaciones de dinero',async()=>{
  await assert.rejects(verifiedIdentity({headers:{authorization:'Bearer driver_session_sin_firma'}}),
    e=>e instanceof PaymentAccessError&&e.status===401);
  await assert.rejects(verifiedIdentity({headers:{authorization:''}}),
    e=>e instanceof PaymentAccessError&&e.status===401);
  assert.throws(()=>safeId('../anotherAccount'));
});
