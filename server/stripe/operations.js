import Stripe from 'stripe';
import {requireSandbox,PaymentAccessError,getDocument,patchDocument} from './security.js';
import {calculateConnectQuote,captureAgainstAuthorization,POLICY_VERSION} from '../../src/stripeConnectQuote.js';

export function testStripe(){
  requireSandbox();
  return new Stripe(process.env.STRIPE_SECRET_KEY,{maxNetworkRetries:1,timeout:10000});
}
const num=(key,min,max)=>{
  const value=Number(process.env[key]);
  if(!Number.isSafeInteger(value)||value<min||value>max)
    throw new PaymentAccessError(503,'Configura '+key+' correctamente en Preview');
  return value;
};
export function pricingPolicy(){
  requireSandbox();
  return {
    processingRateBps:num('STRIPE_TEST_PROCESSING_RATE_BPS',0,9900),
    processingFixedCents:num('STRIPE_TEST_PROCESSING_FIXED_CENTS',0,50000),
    processingTaxBps:num('STRIPE_TEST_PROCESSING_TAX_BPS',0,10000),
    connectEstimatedFeeCents:num('STRIPE_TEST_CONNECT_FEE_CENTS',0,50000)
  };
}
export const quoteFor=baseFareCents=>calculateConnectQuote({...pricingPolicy(),baseFareCents});
export async function authorizedOrder(tripId){
  const route=await getDocument('rutas',tripId),order=await getDocument('stripeOrders',tripId);
  if(order.tripId!==tripId||!order.clientId||!order.driverId||
     order.clientId!==route.clientId||order.driverId!==route.driverId)
    throw new PaymentAccessError(409,'Viaje y orden de pago no corresponden');
  if(order.currency!=='mxn'||!Number.isSafeInteger(order.totalCents)||
     order.totalCents<=0||!Number.isSafeInteger(order.driverCents))
    throw new PaymentAccessError(409,'Orden de pago incompleta');
  return {route,order};
}
export function requireApprovedOrder(order){
  if(order.approvedByRole!=='triplogix_admin'||!order.approvedAt||!order.clientAcceptedAt)
    throw new PaymentAccessError(409,'Falta validación de tarifa y consentimiento del cliente');
  if(!order.quote||order.quote.version!==POLICY_VERSION)
    throw new PaymentAccessError(409,'Tarifa no generada por el servidor');
  const expected=quoteFor(order.baseFareCents);
  if(expected.totalCents!==order.totalCents||
     expected.driverCents!==order.driverCents||
     expected.commissionCents!==order.commissionCents)
    throw new PaymentAccessError(409,'La política de tarifa cambió; requiere nueva aceptación');
}
export async function createAuthorization({tripId,clientId,stripe}){
  const {route,order}=await authorizedOrder(tripId);
  if(route.clientId!==clientId || order.clientId!==clientId)
    throw new PaymentAccessError(403,'El viaje no pertenece al cliente autenticado');
  if(!['Aceptada','Asignada'].includes(route.status))
    throw new PaymentAccessError(409,'Para autorizar el viaje debe estar asignado');
  requireApprovedOrder(order);
  const connected=await getDocument('stripeConnectDrivers',order.driverId,false);
  const accountId=connected?.accountId;
  if(typeof accountId!=='string'||!/^acct_[A-Za-z0-9]+$/.test(accountId))
    throw new PaymentAccessError(409,'Conductor sin cuenta Stripe Connect de prueba');
  const account=await stripe.accounts.retrieve(accountId);
  if(!account.charges_enabled||!account.payouts_enabled)
    throw new PaymentAccessError(409,'Cuenta del conductor pendiente de validación');
  if(order.paymentIntentId){
    const existing=await stripe.paymentIntents.retrieve(order.paymentIntentId);
    if(existing.livemode||existing.metadata?.tripId!==tripId||
       existing.metadata?.driverId!==order.driverId||
       existing.metadata?.connectDestination!==accountId||
       existing.transfer_data?.destination)
      throw new PaymentAccessError(409,'Intento anterior no pertenece a la operación');
    return {id:existing.id,clientSecret:existing.client_secret,status:existing.status,quote:order.quote};
  }
  const created=await stripe.paymentIntents.create({
    amount:order.totalCents,currency:'mxn',
    payment_method_types:['card'],capture_method:'manual',
    // No transferir ahora: la comisión REAL se conoce tras la captura.
    // Un segundo paso enviará total - 10% - fee real a la cuenta Connect.
    transfer_group:'triplogix_'+tripId,
    metadata:{tripId,clientId,driverId:order.driverId,
      connectDestination:accountId,policy:POLICY_VERSION}
  },{idempotencyKey:'triplogix-test-authorize-'+tripId+'-'+order.approvedAt});
  await patchDocument('stripeOrders',tripId,{
    paymentIntentId:created.id,authRequestedAt:new Date().toISOString(),
    state:'awaiting_card_confirmation'
  });
  return {id:created.id,clientSecret:created.client_secret,status:created.status,quote:order.quote};
}
export async function captureTrip({tripId,adminUid,stripe}){
  const {route,order}=await authorizedOrder(tripId);
  requireApprovedOrder(order);
  if(route.status!=='Finalizado')throw new PaymentAccessError(409,'Viaje no finalizado');
  if(!order.paymentIntentId||!Number.isSafeInteger(order.finalBaseFareCents)||
     order.finalApprovedBy!==adminUid||!order.finalApprovedAt)
    throw new PaymentAccessError(409,'Falta tarifa final aprobada por despacho');
  const pi=await stripe.paymentIntents.retrieve(order.paymentIntentId);
  if(pi.livemode||pi.metadata?.tripId!==tripId||pi.capture_method!=='manual')
    throw new PaymentAccessError(409,'Autorización Stripe inválida');
  if(pi.status==='succeeded')return {id:pi.id,status:'succeeded',alreadyCaptured:true};
  if(pi.status!=='requires_capture')throw new PaymentAccessError(409,'No hay autorización capturable');
  const final=captureAgainstAuthorization({
    authorizedTotalCents:pi.amount_capturable,
    finalBaseFareCents:order.finalBaseFareCents,pricing:pricingPolicy()
  });
  if(!final.allowed)throw new PaymentAccessError(409,'El total final supera la autorización. Solicita aceptación y nueva autorización; no se cobra automáticamente.');
  const captured=await stripe.paymentIntents.capture(pi.id,{
    amount_to_capture:final.amountToCaptureCents
  },{idempotencyKey:'triplogix-test-capture-'+tripId+'-'+order.finalApprovedAt});
  await patchDocument('stripeOrders',tripId,{
    state:'capture_requested',
    capturedCents:captured.amount_received||0,captureRequestedAt:new Date().toISOString()
  });
  return {id:captured.id,status:captured.status,amountReceivedCents:captured.amount_received||0};
}
