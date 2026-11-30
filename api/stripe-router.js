import action0 from '../handlers/stripe/accept-quote.js';
import action1 from '../handlers/stripe/approve-final.js';
import action2 from '../handlers/stripe/approve-quote.js';
import action3 from '../handlers/stripe/authorize.js';
import action4 from '../handlers/stripe/cancel.js';
import action5 from '../handlers/stripe/capture.js';
import action6 from '../handlers/stripe/connect-onboard.js';
import action7 from '../handlers/stripe/driver-status.js';
import action8 from '../handlers/stripe/settle.js';

const handlers=new Map([
  ['accept-quote',action0],
  ['approve-final',action1],
  ['approve-quote',action2],
  ['authorize',action3],
  ['cancel',action4],
  ['capture',action5],
  ['connect-onboard',action6],
  ['driver-status',action7],
  ['settle',action8]
]);
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  const action=req.query?._triplogix_action;
  if(typeof action!=='string'||!handlers.has(action))return res.status(404).json({error:'Ruta no disponible'});
  return handlers.get(action)(req,res);
}
