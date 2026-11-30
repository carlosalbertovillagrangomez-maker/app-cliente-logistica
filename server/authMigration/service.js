import {workloadIdentityConfigured} from '../stripe/workloadIdentity.js';
import {PaymentAccessError,verifiedIdentity,getDocument,firestoreToken} from '../stripe/security.js';
import {verifyInvite,normalizeEmail} from './invite.js';

export const authMigrationEnabled=()=>process.env.VERCEL_ENV==='preview'&&
  process.env.TRIPLOGIX_AUTH_MIGRATION_ENABLED==='true'&&
  Boolean(process.env.FIREBASE_PROJECT_ID)&&
  process.env.FIREBASE_PROJECT_ID!=='sistema-transporte-dec9d';
export function requireMigration(){
  if(!authMigrationEnabled())throw new PaymentAccessError(423,'Migración segura disponible únicamente en Preview');
  if(!workloadIdentityConfigured()||
     !process.env.TRIPLOGIX_MIGRATION_SIGNING_KEY)
    throw new PaymentAccessError(503,'No están configuradas las credenciales seguras de migración');
}
export function applyCors(req,res){
  const origin=String(req.headers.origin||'');
  const allowed=String(process.env.TRIPLOGIX_MIGRATION_ALLOWED_ORIGINS||'')
    .split(',').map(s=>s.trim()).filter(Boolean);
  if(origin&&allowed.includes(origin)){
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Vary','Origin');
    res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods','POST, GET, OPTIONS');
  }
  res.setHeader('Cache-Control','no-store');
}
export async function verifiedMigrationIdentity(req){
  requireMigration();
  const user=await verifiedIdentity(req);
  if(user.emailVerified!==true||!user.email)
    throw new PaymentAccessError(403,'Confirma primero el correo mediante Firebase Authentication');
  return user;
}
const safeProfile=obj=>{
  const forbidden=/^(password|passwordHash|passwordResetRequired|passwordChangedAt|stripe.*|bank.*|clabe|card.*|pushToken|refreshToken|accessToken|secret.*)$/i;
  return Object.fromEntries(Object.entries(obj||{}).filter(([key])=>!forbidden.test(key)));
};

export async function linkedProfile(uid,role){
  const binding=await getDocument('stripeIdentityBindings',uid,false);
  if(!binding||binding.status!=='verified')
    throw new PaymentAccessError(404,'Esta identidad aún no está vinculada a un expediente existente');
  const key=role==='cliente'?'clientId':role==='conductor'?'driverId':null;
  const collection=role==='cliente'?'clientes':'conductores';
  if(!key||!binding[key])
    throw new PaymentAccessError(403,'La cuenta pertenece a otra aplicación');
  const profile=await getDocument(collection,binding[key]);
  if(profile.status==='Inactivo'||(role==='conductor'&&profile.status!=='Aprobado'))
    throw new PaymentAccessError(403,'Expediente suspendido o no aprobado');
  return {role,profile:safeProfile(profile),uid};
}

export async function claimInvite(identity,token,role){
  const invite=verifyInvite(token,process.env.TRIPLOGIX_MIGRATION_SIGNING_KEY);
  if(invite.role!==role||invite.email!==normalizeEmail(identity.email))
    throw new PaymentAccessError(403,'La invitación no corresponde al correo verificado y aplicación');
  const collection=role==='cliente'?'clientes':'conductores';
  const profile=await getDocument(collection,invite.legacyId);
  if(profile.status==='Inactivo'||(role==='conductor'&&profile.status!=='Aprobado'))
    throw new PaymentAccessError(403,'Expediente no habilitado para migrar');

  const existing=await getDocument('stripeIdentityBindings',identity.uid,false);
  if(existing){
    const key=role==='cliente'?'clientId':'driverId';
    if(existing.status==='verified'&&existing[key]===invite.legacyId)
      return linkedProfile(identity.uid,role);
    throw new PaymentAccessError(409,'Esta identidad ya tiene una vinculación diferente');
  }

  // Commit atómico con precondiciones create-only:
  // un usuario no puede adquirir dos expedientes y un expediente no puede
  // vincularse dos veces, incluso con múltiples solicitudes concurrentes.
  const project=encodeURIComponent(process.env.FIREBASE_PROJECT_ID);
  const root='projects/'+project+'/databases/(default)/documents/';
  const firestoreBase='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents:commit';
  const bindId=identity.uid;
  const ownerId=role+'_'+invite.legacyId;
  const fields=obj=>Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,
    typeof v==='string'?{stringValue:v}:{booleanValue:Boolean(v)}]));
  const at=new Date().toISOString();
  const binding={status:'verified',email:invite.email,linkedAt:at,
    ...(role==='cliente'?{clientId:invite.legacyId}:{driverId:invite.legacyId}),
    authProvider:'firebase-email-verified',migrationVersion:'v1'};
  const owner={uid:identity.uid,role,legacyId:invite.legacyId,linkedAt:at};
  const writes=[
    {update:{name:root+'stripeIdentityBindings/'+bindId,fields:fields(binding)},
      currentDocument:{exists:false}},
    {update:{name:root+'stripeLegacyLinks/'+ownerId,fields:fields(owner)},
      currentDocument:{exists:false}}
  ];
  const result=await fetch(firestoreBase,{
    method:'POST',
    headers:{Authorization:'Bearer '+await firestoreToken(),'Content-Type':'application/json'},
    body:JSON.stringify({writes}),signal:AbortSignal.timeout(10000)
  });
  if(!result.ok){
    if([400,409,412].includes(result.status))
      throw new PaymentAccessError(409,'El expediente ya está vinculado o se está verificando. Solicita ayuda a administración.');
    throw new PaymentAccessError(503,'No se pudo registrar la vinculación de forma segura');
  }
  return linkedProfile(identity.uid,role);
}
