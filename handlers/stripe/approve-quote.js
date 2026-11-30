import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {method,requireSandbox,verifiedIdentity,safeId,getDocument,patchDocument,PaymentAccessError,errorReply} from '../../server/stripe/security.js';
import {quoteFor} from '../../server/stripe/operations.js';
export default withWorkloadIdentity(async function handler(req,res){
  try{
    method(req,'POST');requireSandbox();
    const actor=await verifiedIdentity(req);
    if(!actor.admin)throw new PaymentAccessError(403,'Solo administrador de pagos verificado');
    const tripId=safeId(req.body?.tripId),baseFareCents=req.body?.baseFareCents;
    const route=await getDocument('rutas',tripId);
    if(!['Aceptada','Asignada'].includes(route.status)||!route.clientId||!route.driverId)
      throw new PaymentAccessError(409,'Viaje sin conductor asignado o sin clientId verificado');
    const existing=await getDocument('stripeOrders',tripId,false);
    if(existing?.paymentIntentId)throw new PaymentAccessError(409,'No se puede cambiar un importe ya autorizado');
    const quote=quoteFor(baseFareCents);
    const approvedAt=new Date().toISOString();
    await patchDocument('stripeOrders',tripId,{
      tripId,clientId:route.clientId,driverId:route.driverId,
      quote,baseFareCents,totalCents:quote.totalCents,driverCents:quote.driverCents,
      commissionCents:quote.commissionCents,estimatedStripeFeeCents:quote.estimatedProcessingCents,
      currency:'mxn',
      approvedAt,approvedBy:actor.uid,approvedByRole:'triplogix_admin',
      state:'waiting_for_customer_acceptance',clientAcceptedAt:null
    });
    return res.status(200).json({tripId,quote,approvedAt,state:'waiting_for_customer_acceptance'});
  }catch(error){return errorReply(res,error);}
});
