import {withWorkloadIdentity} from '../server/stripe/workloadIdentity.js';
import {method,requireSandbox,safeId,verifyBoundUser,getDocument,patchDocument,PaymentAccessError,errorReply} from '../server/stripe/security.js';
import {testStripe} from '../server/stripe/operations.js';
// Sustituye el archivo inválido src/api/setup-intent.js de la versión previa.
// Nunca acepta teléfono o customerId arbitrarios como prueba de identidad.
export default withWorkloadIdentity(async function handler(req,res){
  try{
    method(req,'POST');requireSandbox();
    const clientId=safeId(req.body?.clientId);
    const {record}=await verifyBoundUser(req,'clientes',clientId);
    if(record.status==='Inactivo')throw new PaymentAccessError(403,'Cuenta inactiva');
    const stripe=testStripe();
    const stripeRecord=await getDocument('stripeCustomers',clientId,false);
    let customer;
    if(stripeRecord?.customerId){
      customer=await stripe.customers.retrieve(stripeRecord.customerId);
      if(customer.deleted)throw new PaymentAccessError(409,'Cliente Stripe de prueba eliminado');
    }else{
      customer=await stripe.customers.create({
        name:record.name||undefined,phone:record.phone||undefined,
        metadata:{triplogixClientId:clientId}
      },{idempotencyKey:'triplogix-test-customer-'+clientId});
      await patchDocument('stripeCustomers',clientId,{customerId:customer.id,clientId,environment:'test'});
    }
    const intent=await stripe.setupIntents.create({
      customer:customer.id,payment_method_types:['card'],
      usage:'off_session',
      metadata:{triplogixClientId:clientId}
    });
    return res.status(200).json({clientSecret:intent.client_secret,customerId:customer.id,sandbox:true});
  }catch(error){return errorReply(res,error);}
});
