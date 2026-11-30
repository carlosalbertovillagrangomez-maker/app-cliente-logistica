import {withWorkloadIdentity} from '../../server/stripe/workloadIdentity.js';
import {PaymentAccessError,errorReply} from '../../server/stripe/security.js';
import {applyCors,verifiedMigrationIdentity,linkedProfile} from '../../server/authMigration/service.js';
export default withWorkloadIdentity(async function handler(req,res){
  applyCors(req,res);
  if(req.method==='OPTIONS')return res.status(204).end();
  try{
    if(req.method!=='GET')throw new PaymentAccessError(405,'Método no permitido');
    const user=await verifiedMigrationIdentity(req);
    if(!['cliente','conductor'].includes(req.query?.role))
      throw new PaymentAccessError(400,'Aplicación inválida');
    const linked=await linkedProfile(user.uid,req.query.role);
    return res.status(200).json(linked);
  }catch(e){return errorReply(res,e);}
});
