import {sandboxEnabled} from '../../server/stripe/security.js';
export default function handler(req,res){
  if(req.method!=='GET')return res.status(405).json({error:'Método no permitido'});
  res.setHeader('Cache-Control','no-store');
  return res.status(200).json({
    sandboxEnabled:sandboxEnabled(),livemode:false,commissionBps:1000,currency:'mxn',
    realChargesEnabled:false,requiresVerifiedFirebaseAuth:true,
    message:sandboxEnabled()?'Sólo datos de prueba; no existen cargos reales.':'Stripe Connect desactivado por defecto.'
  });
}
