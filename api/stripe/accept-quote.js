import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {method,requireSandbox,safeId,verifyBoundUser,getDocument,patchDocument,PaymentAccessError,errorReply} from '../../server/stripe/security.js';
export default withWorkloadIdentity(async function handler(req,res){
  try{
    method(req,'POST');requireSandbox();
    const clientId=safeId(req.body?.clientId),tripId=safeId(req.body?.tripId);
    const {record}=await verifyBoundUser(req,'clientes',clientId);
    const route=await getDocument('rutas',tripId),order=await getDocument('stripeOrders',tripId);
    if(route.clientId!==clientId||order.clientId!==clientId||order.tripId!==tripId)
      throw new PaymentAccessError(403,'Viaje no pertenece al cliente');
    if(order.approvedByRole!=='triplogix_admin'||!order.approvedAt||
       order.paymentIntentId||req.body?.accepted!==true||req.body?.totalCents!==order.totalCents)
      throw new PaymentAccessError(409,'Debes aceptar expresamente el precio total aprobado');
    if(record.status==='Inactivo')throw new PaymentAccessError(403,'Cuenta inactiva');
    const clientAcceptedAt=new Date().toISOString();
    await patchDocument('stripeOrders',tripId,{clientAcceptedAt,state:'accepted_by_client'});
    return res.status(200).json({tripId,clientAcceptedAt,amountCents:order.totalCents,currency:'mxn'});
  }catch(error){return errorReply(res,error);}
});
