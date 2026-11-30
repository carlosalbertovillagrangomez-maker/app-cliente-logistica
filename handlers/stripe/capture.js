import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {method,requireSandbox,safeId,verifiedIdentity,PaymentAccessError,errorReply} from '../../server/stripe/security.js';
import {captureTrip,testStripe} from '../../server/stripe/operations.js';
export default withWorkloadIdentity(async function handler(req,res){
  try{
    method(req,'POST');requireSandbox();
    const actor=await verifiedIdentity(req);
    if(!actor.admin)throw new PaymentAccessError(403,'Captura reservada a despachador con rol financiero');
    const tripId=safeId(req.body?.tripId);
    const result=await captureTrip({tripId,adminUid:actor.uid,stripe:testStripe()});
    return res.status(200).json({...result,livemode:false});
  }catch(error){return errorReply(res,error);}
});
