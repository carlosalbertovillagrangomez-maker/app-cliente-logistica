import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {PaymentAccessError,errorReply} from '../../server/stripe/security.js';
import {applyCors,verifiedMigrationIdentity,claimInvite} from '../../server/authMigration/service.js';
export default withWorkloadIdentity(async function handler(req,res){
  applyCors(req,res);
  if(req.method==='OPTIONS')return res.status(204).end();
  try{
    if(req.method!=='POST')throw new PaymentAccessError(405,'Método no permitido');
    const user=await verifiedMigrationIdentity(req);
    const invite=String(req.body?.invite||'');
    const role=req.body?.role;
    if(invite.length>1400)throw new PaymentAccessError(400,'Invitación inválida');
    const linked=await claimInvite(user,invite,role);
    return res.status(200).json(linked);
  }catch(e){return errorReply(res,e);}
});
