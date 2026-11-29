import crypto from 'node:crypto';

export const INVITE_AUDIENCE='triplogix-auth-migration-v1';
export const normalizeEmail=value=>String(value||'').trim().toLowerCase();
export const validRole=role=>role==='cliente'||role==='conductor';
const idPattern=/^[a-zA-Z0-9_-]{8,160}$/;

export function signingKey(raw){
  const secret=Buffer.from(String(raw||''),'base64url');
  if(secret.length!==32)throw new Error('La clave de migración debe tener 32 bytes aleatorios en base64url');
  return secret;
}
const signature=(body,secret)=>crypto.createHmac('sha256',signingKey(secret)).update(body).digest('base64url');
export function issueInvite({role,legacyId,email,ttlSeconds=1800,now=Math.floor(Date.now()/1000)},secret){
  if(!validRole(role)||!idPattern.test(String(legacyId||'')))throw new Error('Rol o expediente inválido');
  const normalized=normalizeEmail(email);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized))throw new Error('Correo inválido');
  if(!Number.isInteger(ttlSeconds)||ttlSeconds<60||ttlSeconds>3600)throw new Error('Duración máxima de 60 minutos');
  const payload={v:1,aud:INVITE_AUDIENCE,role,legacyId,email:normalized,
    iat:now,exp:now+ttlSeconds,nonce:crypto.randomBytes(24).toString('base64url')};
  const body=Buffer.from(JSON.stringify(payload)).toString('base64url');
  return 'tlx1.'+body+'.'+signature(body,secret);
}
export function verifyInvite(value,secret,{now=Math.floor(Date.now()/1000)}={}){
  const parts=String(value||'').split('.');
  if(parts.length!==3||parts[0]!=='tlx1'||parts[1].length>1000||!parts[2])
    throw new Error('Invitación de migración inválida');
  const expected=Buffer.from(signature(parts[1],secret),'base64url');
  let provided;
  try{provided=Buffer.from(parts[2],'base64url');}catch{throw new Error('Firma inválida');}
  if(provided.length!==expected.length||!crypto.timingSafeEqual(provided,expected))
    throw new Error('Invitación no autorizada');
  let data;
  try{data=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'));}
  catch{throw new Error('Invitación mal formada');}
  if(data.v!==1||data.aud!==INVITE_AUDIENCE||!validRole(data.role)||
     !idPattern.test(data.legacyId)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)||
     typeof data.nonce!=='string'||data.nonce.length<20||
     !Number.isInteger(data.iat)||!Number.isInteger(data.exp)||data.iat>now+60||
     data.exp<=now||data.exp-data.iat>3600)
    throw new Error('Invitación caducada o inválida');
  return data;
}
