// Backend exclusivo de sandbox: rechaza producción, claves live y sesiones locales.
import crypto from 'node:crypto';
const now=()=>Math.floor(Date.now()/1000);
const enc=v=>Buffer.from(v).toString('base64url');
const idOk=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{8,160}$/.test(v);
export class PaymentAccessError extends Error{
  constructor(status,message){super(message);this.status=status;}
}
export const sandboxEnabled=(env=process.env)=>env.STRIPE_CONNECT_SANDBOX_ENABLED==='true'&&
  (env.VERCEL_ENV==='preview'||env.NODE_ENV==='test')&&
  /^sk_test_[A-Za-z0-9_]+$/.test(env.STRIPE_SECRET_KEY||'');
export function requireSandbox(){
  if(!sandboxEnabled())throw new PaymentAccessError(423,'Stripe Connect desactivado: sólo prueba en Preview con sk_test_');
  if(!process.env.FIREBASE_PROJECT_ID||!process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
    throw new PaymentAccessError(503,'Falta configurar credenciales privadas de Firebase');
}
export function safeId(value){
  if(!idOk(value))throw new PaymentAccessError(400,'Identificador inválido');
  return value;
}
export const method=(req,verb)=>{
  if(req.method!==verb)throw new PaymentAccessError(405,'Método no permitido');
};
export const errorReply=(res,error)=>{
  const status=error instanceof PaymentAccessError?error.status:500;
  if(status===500)console.error('stripe sandbox',error?.name,error?.message);
  return res.status(status).json({error:status===500?'Operación de prueba no disponible':error.message});
};
export function cors(req,res){
  const origin=String(req.headers.origin||'');
  const allowed=String(process.env.STRIPE_TEST_ALLOWED_ORIGINS||'').split(',').map(s=>s.trim());
  if(origin&&allowed.includes(origin)){
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Vary','Origin');
    res.setHeader('Access-Control-Allow-Headers','Authorization,Content-Type');
    res.setHeader('Access-Control-Allow-Methods','POST,GET,OPTIONS');
  }
}
let certCache={until:0,values:{}};
async function firebaseCerts(){
  if(Date.now()<certCache.until)return certCache.values;
  const res=await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',{signal:AbortSignal.timeout(8000)});
  if(!res.ok)throw new PaymentAccessError(503,'No se pudo validar identidad Firebase');
  certCache={values:await res.json(),until:Date.now()+30*60*1000};
  return certCache.values;
}
export async function verifiedIdentity(req){
  const bearer=String(req.headers.authorization||'');
  if(!bearer.startsWith('Bearer '))throw new PaymentAccessError(401,'Se requiere Firebase Authentication');
  const parts=bearer.slice(7).split('.');
  if(parts.length!==3)throw new PaymentAccessError(401,'Token inválido');
  let h,p;
  try{h=JSON.parse(Buffer.from(parts[0],'base64url'));p=JSON.parse(Buffer.from(parts[1],'base64url'));}
  catch{throw new PaymentAccessError(401,'Token inválido');}
  const project=process.env.FIREBASE_PROJECT_ID,t=now();
  if(h.alg!=='RS256'||!h.kid||p.aud!==project||p.iss!=='https://securetoken.google.com/'+project||
    !p.sub||p.sub.length>128||!Number.isFinite(p.exp)||p.exp<=t||
    !Number.isFinite(p.iat)||p.iat>t||!Number.isFinite(p.auth_time)||p.auth_time>t)
    throw new PaymentAccessError(401,'Token Firebase vencido o incorrecto');
  const cert=(await firebaseCerts())[h.kid];
  if(!cert||!crypto.verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),cert,Buffer.from(parts[2],'base64url')))
    throw new PaymentAccessError(401,'Firma Firebase incorrecta');
  return {uid:p.sub,admin:p.admin===true,email:typeof p.email==='string'?p.email:'',
    emailVerified:p.email_verified===true};
}
let oauth={token:'',until:0};
function serviceAccount(){
  let data={};
  try{data=JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON||'{}');}catch{data=null;}
  if(!data.private_key||!data.client_email||data.project_id!==process.env.FIREBASE_PROJECT_ID)
    throw new PaymentAccessError(503,'La cuenta de servicio no coincide con Firebase');
  return data;
}
export async function firestoreToken(){
  if(oauth.token&&Date.now()<oauth.until)return oauth.token;
  const acc=serviceAccount(),t=now();
  const head=enc(JSON.stringify({alg:'RS256',typ:'JWT'}));
  const body=enc(JSON.stringify({iss:acc.client_email,sub:acc.client_email,scope:'https://www.googleapis.com/auth/datastore',
    aud:'https://oauth2.googleapis.com/token',iat:t,exp:t+3000}));
  const unsigned=head+'.'+body;
  const signature=crypto.sign('RSA-SHA256',Buffer.from(unsigned),acc.private_key).toString('base64url');
  const res=await fetch('https://oauth2.googleapis.com/token',{method:'POST',
    headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+signature}),
    signal:AbortSignal.timeout(8000)});
  if(!res.ok)throw new PaymentAccessError(503,'No se pudo autenticar Firebase');
  const token=await res.json();
  oauth={token:token.access_token,until:Date.now()+Math.max(300,token.expires_in-120)*1000};
  return oauth.token;
}
const firePath=(coll,id)=>'https://firestore.googleapis.com/v1/projects/'+
  encodeURIComponent(process.env.FIREBASE_PROJECT_ID)+'/databases/(default)/documents/'+encodeURIComponent(coll)+'/'+
  encodeURIComponent(safeId(id));
const unpack=v=>{
  if(v.stringValue!==undefined)return v.stringValue;
  if(v.integerValue!==undefined)return Number(v.integerValue);
  if(v.doubleValue!==undefined)return Number(v.doubleValue);
  if(v.booleanValue!==undefined)return v.booleanValue;
  if(v.nullValue!==undefined)return null;
  if(v.timestampValue!==undefined)return v.timestampValue;
  if(v.arrayValue!==undefined)return (v.arrayValue.values||[]).map(unpack);
  if(v.mapValue!==undefined)return Object.fromEntries(Object.entries(v.mapValue.fields||{}).map(([k,x])=>[k,unpack(x)]));
  return null;
};
const pack=v=>{
  if(v===null||v===undefined)return {nullValue:null};
  if(typeof v==='string')return {stringValue:v};
  if(typeof v==='boolean')return {booleanValue:v};
  if(typeof v==='number'){
    if(!Number.isFinite(v))throw new PaymentAccessError(400,'Número inválido');
    return Number.isInteger(v)?{integerValue:String(v)}:{doubleValue:v};
  }
  if(Array.isArray(v))return {arrayValue:{values:v.map(pack)}};
  if(typeof v==='object')return {mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,pack(x)]))}};
  throw new PaymentAccessError(400,'Valor inválido');
};
export async function getDocument(coll,id,required=true){
  const res=await fetch(firePath(coll,id),{
    headers:{Authorization:'Bearer '+await firestoreToken()},signal:AbortSignal.timeout(8000)});
  if(res.status===404&&!required)return null;
  if(res.status===404)throw new PaymentAccessError(404,'Registro inexistente');
  if(!res.ok)throw new PaymentAccessError(503,'Error leyendo Firestore');
  const obj=await res.json();
  return {id,...Object.fromEntries(Object.entries(obj.fields||{}).map(([k,v])=>[k,unpack(v)]))};
}
export async function patchDocument(coll,id,fields){
  const mask=new URLSearchParams();
  Object.keys(fields).forEach(k=>mask.append('updateMask.fieldPaths',k));
  const res=await fetch(firePath(coll,id)+'?'+mask,{method:'PATCH',
    headers:{Authorization:'Bearer '+await firestoreToken(),'Content-Type':'application/json'},
    body:JSON.stringify({fields:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,pack(v)]))}),
    signal:AbortSignal.timeout(8000)});
  if(!res.ok)throw new PaymentAccessError(503,'Error actualizando Firestore');
}
export async function verifyBoundUser(req,collection,id){
  const identity=await verifiedIdentity(req);
  // La relación UID -> expediente se verifica con un documento PRIVADO que
  // ninguna app puede crear ni actualizar mediante Firestore SDK.
  const binding=await getDocument('stripeIdentityBindings',identity.uid,false);
  const key=collection==='clientes'?'clientId':collection==='conductores'?'driverId':null;
  if(!key||!binding||binding.status!=='verified'||binding[key]!==id)
    throw new PaymentAccessError(403,'Falta la verificación privada de identidad de Stripe');
  const record=await getDocument(collection,id);
  if(record.authUid&&record.authUid!==identity.uid)
    throw new PaymentAccessError(403,'El expediente no coincide con Firebase Auth');
  return {identity,record};
}
