import {method,PaymentAccessError,errorReply} from '../../server/stripe/security.js';
import {calculateConnectQuote} from '../../src/stripeConnectQuote.js';
export default function handler(req,res){
  try{
    method(req,'POST');
    if(process.env.VERCEL_ENV==='production')throw new PaymentAccessError(423,'No disponible en producción');
    const quote=calculateConnectQuote({
      baseFareCents:req.body?.baseFareCents,
      processingRateBps:360,processingFixedCents:300,
      processingTaxBps:1600,connectEstimatedFeeCents:0
    });
    return res.status(200).json({
      ...quote,simulatorOnly:true,
      notice:'Ejemplo con tarifa estándar MX: no genera órdenes, cargos ni autorización.'
    });
  }catch(error){return errorReply(res,error);}
}
