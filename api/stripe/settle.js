import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {method,requireSandbox,safeId,verifiedIdentity,PaymentAccessError,errorReply} from '../../server/stripe/security.js';
import {testStripe} from '../../server/stripe/operations.js';
import {settleCapturedTrip} from '../../server/stripe/settlement.js';

export default withWorkloadIdentity(async function handler(req,res){
  try{
    method(req,'POST');requireSandbox();
    const actor=await verifiedIdentity(req);
    if(!actor.admin)throw new PaymentAccessError(403,'Solo administración financiera verificada');
    const tripId=safeId(req.body?.tripId);
    if(req.body?.verifiedReconciliation!==true)
      throw new PaymentAccessError(400,'Confirma conciliación del cargo de prueba antes de transferir');
    const result=await settleCapturedTrip({tripId,stripe:testStripe()});
    res.setHeader('Cache-Control','no-store');
    return res.status(200).json(result);
  }catch(error){return errorReply(res,error);}
});
