import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {method,requireSandbox,safeId,verifiedIdentity,verifyBoundUser,getDocument,PaymentAccessError,errorReply} from '../../server/stripe/security.js';
import {testStripe} from '../../server/stripe/operations.js';
export default withWorkloadIdentity(async function handler(req,res){
  try{
    method(req,'POST');requireSandbox();
    const tripId=safeId(req.body?.tripId);
    const identity=await verifiedIdentity(req);
    const route=await getDocument('rutas',tripId);
    const order=await getDocument('stripeOrders',tripId,false);
    if(!order?.paymentIntentId||order.clientId!==route.clientId)
      throw new PaymentAccessError(409,'No se encontró una autorización de este viaje');
    if(!identity.admin){
      const clientId=safeId(req.body?.clientId);
      if(clientId!==route.clientId)throw new PaymentAccessError(403,'El viaje no pertenece al cliente');
      await verifyBoundUser(req,'clientes',clientId);
    }
    if(route.status!=='Cancelado')
      throw new PaymentAccessError(409,'Primero debe constar la cancelación operativa del viaje');
    const stripe=testStripe();
    const pi=await stripe.paymentIntents.retrieve(order.paymentIntentId);
    if(pi.livemode||pi.metadata?.tripId!==tripId)throw new PaymentAccessError(409,'Operación Stripe no coincide');
    if(pi.status==='succeeded')throw new PaymentAccessError(409,'El pago ya fue capturado; requiere proceso separado de reembolso y reversión');
    if(pi.status==='canceled')return res.status(200).json({id:pi.id,status:pi.status,alreadyCanceled:true});
    if(!['requires_capture','requires_confirmation','requires_action','requires_payment_method','processing'].includes(pi.status))
      throw new PaymentAccessError(409,'La autorización no se puede cancelar en este estado');
    const canceled=await stripe.paymentIntents.cancel(pi.id,{cancellation_reason:'requested_by_customer'},
      {idempotencyKey:'triplogix-test-void-'+tripId});
    // El webhook firmado es la fuente financiera definitiva.
    return res.status(200).json({id:canceled.id,status:canceled.status,livemode:false});
  }catch(error){return errorReply(res,error);}
});
