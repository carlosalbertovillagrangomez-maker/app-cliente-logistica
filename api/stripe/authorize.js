import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {method,requireSandbox,safeId,verifyBoundUser,PaymentAccessError,errorReply} from '../../server/stripe/security.js';
import {createAuthorization,testStripe} from '../../server/stripe/operations.js';
export default withWorkloadIdentity(async function handler(req,res){
  try{
    method(req,'POST');requireSandbox();
    const tripId=safeId(req.body?.tripId),clientId=safeId(req.body?.clientId);
    await verifyBoundUser(req,'clientes',clientId);
    const result=await createAuthorization({tripId,clientId,stripe:testStripe()});
    res.setHeader('Cache-Control','no-store');
    return res.status(200).json({...result,livemode:false});
  }catch(error){return errorReply(res,error);}
});
