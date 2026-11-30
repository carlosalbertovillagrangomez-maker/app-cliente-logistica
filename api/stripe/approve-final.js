import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {method,requireSandbox,verifiedIdentity,safeId,getDocument,patchDocument,PaymentAccessError,errorReply} from '../../server/stripe/security.js';
import {captureAgainstAuthorization} from '../../src/stripeConnectQuote.js';
import {pricingPolicy} from '../../server/stripe/operations.js';
export default withWorkloadIdentity(async function handler(req,res){
  try{
    method(req,'POST');requireSandbox();
    const actor=await verifiedIdentity(req);
    if(!actor.admin)throw new PaymentAccessError(403,'Solo despachador con rol financiero');
    const tripId=safeId(req.body?.tripId);
    if(req.body?.reviewedReceipt!==true)throw new PaymentAccessError(400,'Confirma revisión del recibo final');
    const route=await getDocument('rutas',tripId);
    const order=await getDocument('stripeOrders',tripId);
    if(route.status!=='Finalizado'||route.driverId!==order.driverId||
       route.clientId!==order.clientId||!order.paymentIntentId)
      throw new PaymentAccessError(409,'Viaje no finalizado o no corresponde a la orden');
    const finalBaseFareCents=req.body?.finalBaseFareCents;
    if(!Number.isSafeInteger(finalBaseFareCents)||finalBaseFareCents<1000)
      throw new PaymentAccessError(400,'Tarifa final inválida');
    // Este es un paso HUMANO transitorio. Un motor tarifario firmado
    // sustituirá esta aprobación antes de habilitar capturas autónomas.
    const result=captureAgainstAuthorization({
      authorizedTotalCents:order.totalCents,finalBaseFareCents,pricing:pricingPolicy()
    });
    if(!result.allowed)throw new PaymentAccessError(409,'Tarifa final mayor que autorización: solicitar nueva aceptación');
    const finalApprovedAt=new Date().toISOString();
    await patchDocument('stripeOrders',tripId,{
      finalBaseFareCents,finalApprovedAt,finalApprovedBy:actor.uid,
      state:'final_reviewed'
    });
    return res.status(200).json({tripId,finalApprovedAt,captureEstimate:result});
  }catch(error){return errorReply(res,error);}
});
