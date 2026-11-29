/**
 * Liquidación Connect DESPUÉS de la captura, sólo sandbox.
 * El importe del conductor se calcula con la comisión REAL de Stripe
 * recuperada desde la balance_transaction del cargo, no con una estimación.
 *
 * Cargos y transferencias separados:
 *   balance plataforma = cargo total - fee Stripe - transferencia = 10%.
 *
 * El estado financiero debe haberse confirmado mediante webhook firmado;
 * Stripe Connect devuelve un tr_*, NO un depósito bancario al conductor.
 */
import {PaymentAccessError,getDocument,patchDocument} from './security.js';
import {authorizedOrder,requireApprovedOrder} from './operations.js';
import {calculateActualSplit,POLICY_VERSION} from '../../src/stripeConnectQuote.js';

export async function settleCapturedTrip({tripId,stripe}){
  const {route,order}=await authorizedOrder(tripId);
  requireApprovedOrder(order);
  if(route.status!=='Finalizado'||!order.finalApprovedAt||!order.paymentIntentId)
    throw new PaymentAccessError(409,'No existe un viaje finalizado con captura aprobada');
  if(order.quote.version!==POLICY_VERSION)throw new PaymentAccessError(409,'Política de reparto incompatible');
  if(order.settlementTransferId)
    return {transferId:order.settlementTransferId,status:'allocated_to_driver',
      alreadyAllocated:true,driverCents:order.driverSettledCents,
      commissionCents:order.commissionSettledCents};

  // El webhook firmado debe constar antes de crear una transferencia.
  if(order.state!=='captured_pending_settlement'||!order.paidAt)
    throw new PaymentAccessError(409,'Falta confirmación de captura mediante webhook');

  const payment=await stripe.paymentIntents.retrieve(order.paymentIntentId,{
    expand:['latest_charge.balance_transaction']
  });
  if(payment.livemode||payment.status!=='succeeded'||payment.metadata?.tripId!==tripId||
     payment.metadata?.driverId!==order.driverId||payment.currency!=='mxn'||
     !Number.isSafeInteger(payment.amount_received)||
     payment.amount_received!==order.finalBaseFareCents)
    throw new PaymentAccessError(409,'El pago capturado no corresponde al viaje y tarifa final');

  const charge=payment.latest_charge;
  if(!charge||typeof charge==='string'||!charge.id||!charge.paid||!charge.captured)
    throw new PaymentAccessError(409,'Cargo o balance de Stripe todavía no disponible');
  const balance=charge.balance_transaction;
  if(!balance||typeof balance==='string'||balance.currency!=='mxn'||
    balance.amount!==payment.amount_received||!Number.isSafeInteger(balance.fee))
    throw new PaymentAccessError(409,'Esperar el detalle real de comisión e impuesto de Stripe');

  const split=calculateActualSplit({
    totalCents:payment.amount_received,stripeFeeCents:balance.fee
  });
  const connected=await getDocument('stripeConnectDrivers',order.driverId,false);
  if(!connected?.accountId||connected.environment!=='test'||connected.accountId!==payment.metadata?.connectDestination)
    throw new PaymentAccessError(409,'Cuenta Connect no coincide con la autorización');
  const account=await stripe.accounts.retrieve(connected.accountId);
  if(account.livemode||account.charges_enabled!==true||account.payouts_enabled!==true)
    throw new PaymentAccessError(409,'Cuenta del conductor no está lista para recibir fondos de prueba');

  const transfer=await stripe.transfers.create({
    amount:split.driverCents,currency:'mxn',destination:connected.accountId,
    source_transaction:charge.id,transfer_group:'triplogix_'+tripId,
    metadata:{tripId,driverId:order.driverId,policy:POLICY_VERSION,
      stripeFeeCents:String(split.stripeFeeCents),mauricioCommissionCents:String(split.commissionCents)}
  },{idempotencyKey:'triplogix-test-transfer-v2-'+tripId+'-'+charge.id});

  if(transfer.livemode||transfer.amount!==split.driverCents||transfer.destination!==connected.accountId)
    throw new PaymentAccessError(409,'Stripe devolvió una transferencia que no coincide');
  await patchDocument('stripeOrders',tripId,{
    state:'allocated_to_driver',settlementTransferId:transfer.id,
    settlementChargeId:charge.id,settlementFeeBalanceTransactionId:balance.id,
    actualStripeFeeCents:split.stripeFeeCents,
    commissionSettledCents:split.commissionCents,
    driverSettledCents:split.driverCents,
    settledAt:new Date().toISOString()
  });
  return {...split,transferId:transfer.id,status:'allocated_to_driver',livemode:false};
}
