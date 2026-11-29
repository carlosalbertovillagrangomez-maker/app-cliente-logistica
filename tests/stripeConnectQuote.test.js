import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateConnectQuote,captureAgainstAuthorization,toCents,fromCents,COMMISSION_BPS} from '../src/stripeConnectQuote.js';
import {sandboxEnabled,requireSandbox,verifiedIdentity,PaymentAccessError,safeId} from '../server/stripe/security.js';
const rates={processingRateBps:360,processingFixedCents:300,processingTaxBps:1600,connectEstimatedFeeCents:0};

test('comisión comercial permanece fija en 10% sobre tarifa base',()=>{
  assert.equal(COMMISSION_BPS,1000);
  const quote=calculateConnectQuote({baseFareCents:toCents(250),...rates});
  assert.equal(quote.commissionCents,2500);
  assert.equal(quote.driverCents,22500);
  assert.equal(quote.totalCents,quote.driverCents+quote.applicationFeeCents);
  assert.equal(quote.processingIncludedCents,quote.totalCents-25000);
  assert.ok(quote.platformNetEstimatedCents>=2500);
  assert.equal(quote.currency,'mxn');
});
test('la comisión 10% conserva redondeos enteros y nunca aumenta la parte del conductor',()=>{
  for(const fare of [1000,1299,10111,60000,999900]){
    const q=calculateConnectQuote({baseFareCents:fare,...rates});
    assert.equal(q.driverCents+q.commissionCents,fare);
    assert.equal(q.totalCents-q.driverCents,q.applicationFeeCents);
    assert.ok(q.totalCents>=fare);
  }
});
test('los cargos de Connect se incluyen en la estimación si existen',()=>{
  const a=calculateConnectQuote({baseFareCents:15000,...rates});
  const b=calculateConnectQuote({baseFareCents:15000,...rates,connectEstimatedFeeCents:200});
  assert.ok(b.totalCents>a.totalCents);
  assert.equal(a.driverCents,b.driverCents);
});
test('captura final menor que autorización permite liberación del resto',()=>{
  const reserved=calculateConnectQuote({baseFareCents:30000,...rates});
  const final=captureAgainstAuthorization({authorizedTotalCents:reserved.totalCents,finalBaseFareCents:25000,pricing:rates});
  assert.equal(final.allowed,true);
  assert.ok(final.amountToCaptureCents<reserved.totalCents);
  assert.equal(final.driverCents,22500);
});
test('captura final mayor que la autorización se bloquea',()=>{
  const reserved=calculateConnectQuote({baseFareCents:15000,...rates});
  const final=captureAgainstAuthorization({authorizedTotalCents:reserved.totalCents,finalBaseFareCents:18000,pricing:rates});
  assert.deepEqual(final.allowed,false);
  assert.equal(final.reason,'final_fare_exceeds_authorization');
});
test('no se aceptan cobros negativos, float de centavos ni moneda extranjera',()=>{
  assert.throws(()=>calculateConnectQuote({baseFareCents:1000.01,...rates}));
  assert.throws(()=>calculateConnectQuote({baseFareCents:-1,...rates}));
  assert.throws(()=>calculateConnectQuote({baseFareCents:1000,...rates,currency:'usd'}));
  assert.throws(()=>calculateConnectQuote({baseFareCents:1000,...rates,processingRateBps:999999}));
});
test('moneda redondea a centavos',()=>{
  assert.equal(toCents(199.995),20000);
  assert.equal(fromCents(20000),200);
});
test('producción y secretos live no pueden habilitar API financiera',()=>{
  assert.equal(sandboxEnabled({STRIPE_CONNECT_SANDBOX_ENABLED:'true',VERCEL_ENV:'production',STRIPE_SECRET_KEY:'sk_test_dummy'}),false);
  assert.equal(sandboxEnabled({STRIPE_CONNECT_SANDBOX_ENABLED:'true',VERCEL_ENV:'preview',STRIPE_SECRET_KEY:'sk_live_dummy'}),false);
  assert.equal(sandboxEnabled({STRIPE_CONNECT_SANDBOX_ENABLED:'false',VERCEL_ENV:'preview',STRIPE_SECRET_KEY:'sk_test_dummy'}),false);
  assert.equal(sandboxEnabled({STRIPE_CONNECT_SANDBOX_ENABLED:'true',VERCEL_ENV:'preview',STRIPE_SECRET_KEY:'sk_test_dummy'}),true);
});
test('sandbox bloqueado con variables de entorno vacías',()=>{
  const prev={...process.env};
  try{
    process.env.VERCEL_ENV='production';
    process.env.STRIPE_CONNECT_SANDBOX_ENABLED='true';
    process.env.STRIPE_SECRET_KEY='sk_live_dummy';
    assert.throws(()=>requireSandbox(),e=>e instanceof PaymentAccessError&&e.status===423);
  }finally{
    process.env.VERCEL_ENV=prev.VERCEL_ENV;
    process.env.STRIPE_CONNECT_SANDBOX_ENABLED=prev.STRIPE_CONNECT_SANDBOX_ENABLED;
    process.env.STRIPE_SECRET_KEY=prev.STRIPE_SECRET_KEY;
  }
});
test('no se acepta driver_session ni client_session como autenticación',async()=>{
  await assert.rejects(verifiedIdentity({headers:{authorization:'Bearer driver_session_sin_firma'}}),
    e=>e instanceof PaymentAccessError&&e.status===401);
  await assert.rejects(verifiedIdentity({headers:{authorization:''}}),
    e=>e instanceof PaymentAccessError&&e.status===401);
  assert.throws(()=>safeId('../anotherAccount'));
});
