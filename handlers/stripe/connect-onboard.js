import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {method,requireSandbox,safeId,verifyBoundUser,getDocument,patchDocument,PaymentAccessError,errorReply,cors} from '../../server/stripe/security.js';
import {testStripe} from '../../server/stripe/operations.js';
export default withWorkloadIdentity(async function handler(req,res){
  cors(req,res);
  if(req.method==='OPTIONS')return res.status(204).end();
  try{
    method(req,'POST');requireSandbox();
    const driverId=safeId(req.body?.driverId);
    const {record}=await verifyBoundUser(req,'conductores',driverId);
    if(record.status==='Inactivo')throw new PaymentAccessError(403,'Conductor inactivo');
    const stripe=testStripe();
    const accountRecord=await getDocument('stripeConnectDrivers',driverId,false);
    let accountId=accountRecord?.accountId;
    if(!accountId){
      const acc=await stripe.accounts.create({
        type:'express',country:'MX',
        email:record.email||undefined,
        capabilities:{transfers:{requested:true},card_payments:{requested:true}},
        metadata:{triplogixDriverId:driverId}
      },{idempotencyKey:'triplogix-test-connect-'+driverId});
      accountId=acc.id;
      await patchDocument('stripeConnectDrivers',driverId,{accountId,driverId,
        environment:'test',createdAt:new Date().toISOString()});
    }
    const returnUrl=process.env.STRIPE_TEST_DRIVER_RETURN_URL;
    const refreshUrl=process.env.STRIPE_TEST_DRIVER_REFRESH_URL;
    if(!/^https:\/\//.test(returnUrl||'')||!/^https:\/\//.test(refreshUrl||''))
      throw new PaymentAccessError(503,'Configura URLs HTTPS de regreso y actualización de onboarding');
    const link=await stripe.accountLinks.create({
      account:accountId,refresh_url:refreshUrl,return_url:returnUrl,type:'account_onboarding'
    });
    return res.status(200).json({url:link.url,expiresAt:link.expires_at,sandbox:true});
  }catch(error){return errorReply(res,error);}
});
