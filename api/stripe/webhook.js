import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {requireSandbox,PaymentAccessError,errorReply,getDocument,patchDocument} from '../../server/stripe/security.js';
import {testStripe} from '../../server/stripe/operations.js';

export const config={api:{bodyParser:false}};

const maxBody=131072;
async function readRaw(req){
  const buffers=[];let length=0;
  for await(const chunk of req){
    length+=chunk.length;
    if(length>maxBody)throw new PaymentAccessError(413,'Evento Stripe demasiado grande');
    buffers.push(chunk);
  }
  return Buffer.concat(buffers);
}
const eventStatus=status=>{
  switch(status){
    case 'succeeded':return 'captured_pending_settlement';
    case 'requires_capture':return 'authorized';
    case 'canceled':return 'canceled';
    case 'requires_payment_method':return 'failed';
    case 'processing':return 'processing';
    default:return 'pending';
  }
};
export default withWorkloadIdentity(async function handler(req,res){
  try{
    if(req.method!=='POST')throw new PaymentAccessError(405,'Método no permitido');
    requireSandbox();
    const secret=process.env.STRIPE_TEST_WEBHOOK_SECRET||'';
    if(!secret.startsWith('whsec_'))throw new PaymentAccessError(503,'Configura secreto de webhook de prueba');
    const stripe=testStripe(),raw=await readRaw(req);
    let event;
    try{event=stripe.webhooks.constructEvent(raw,req.headers['stripe-signature'],secret);}
    catch{throw new PaymentAccessError(400,'Firma de webhook incorrecta');}
    if(event.livemode)return res.status(400).json({error:'Eventos reales deshabilitados'});
    if(!event.id||!/^(evt_)[A-Za-z0-9_]{6,160}$/.test(event.id))
      throw new PaymentAccessError(400,'ID de evento inválido');
    if(!event.type.startsWith('payment_intent.'))return res.status(200).json({received:true,ignored:true});
    const object=event.data?.object||{};
    if(!object.id||!object.id.startsWith('pi_')||!object.metadata?.tripId)
      return res.status(200).json({received:true,ignored:true});
    const tripId=object.metadata.tripId;
    const previousEvent=await getDocument('stripeWebhookEvents',event.id,false);
    if(previousEvent)return res.status(200).json({received:true,duplicate:true});
    const order=await getDocument('stripeOrders',tripId,false);
    if(!order||order.paymentIntentId!==object.id||order.clientId!==object.metadata.clientId||
       order.driverId!==object.metadata.driverId)
      return res.status(200).json({received:true,ignored:true});
    // Consulta el estado ACTUAL de Stripe para que eventos retrasados
    // no puedan devolver una orden de paid a authorized.
    const pi=await stripe.paymentIntents.retrieve(object.id);
    if(pi.livemode)throw new PaymentAccessError(400,'Pago real no permitido');
    const state=order.settlementTransferId&&pi.status==='succeeded'
      ?'allocated_to_driver':eventStatus(pi.status);
    await patchDocument('stripeOrders',tripId,{
      state,providerStatus:pi.status,providerUpdatedAt:new Date().toISOString(),
      lastStripeEventId:event.id,
      ...(pi.status==='succeeded'?{paidAt:new Date().toISOString(),capturedCents:pi.amount_received||0}:{})
    });
    await patchDocument('stripeWebhookEvents',event.id,{
      type:event.type,tripId,paymentIntentId:pi.id,processedAt:new Date().toISOString(),state
    });
    return res.status(200).json({received:true});
  }catch(error){return errorReply(res,error);}
});
