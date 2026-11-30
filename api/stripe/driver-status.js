import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {method,requireSandbox,safeId,verifyBoundUser,getDocument,PaymentAccessError,errorReply,cors} from '../../server/stripe/security.js';
import {testStripe} from '../../server/stripe/operations.js';
export default withWorkloadIdentity(async function handler(req,res){
  cors(req,res);
  if(req.method==='OPTIONS')return res.status(204).end();
  try{
    method(req,'GET');requireSandbox();
    const driverId=safeId(req.query?.driverId);
    await verifyBoundUser(req,'conductores',driverId);
    const accountRecord=await getDocument('stripeConnectDrivers',driverId,false);
    if(!accountRecord?.accountId)return res.status(200).json({
      connected:false,chargesEnabled:false,payoutsEnabled:false,detailsSubmitted:false,livemode:false
    });
    const account=await testStripe().accounts.retrieve(accountRecord.accountId);
    if(account.livemode)throw new PaymentAccessError(409,'No se puede consultar una cuenta real');
    return res.status(200).json({
      connected:true,chargesEnabled:account.charges_enabled===true,
      payoutsEnabled:account.payouts_enabled===true,detailsSubmitted:account.details_submitted===true,
      requirementsDue:(account.requirements?.currently_due||[]).length,livemode:false
    });
  }catch(error){return errorReply(res,error);}
});
