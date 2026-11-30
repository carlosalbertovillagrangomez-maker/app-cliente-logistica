import {AsyncLocalStorage} from 'node:async_hooks';

const projectId='triplogix-auth-staging';
const audience='//iam.googleapis.com/projects/932126690715/locations/global/workloadIdentityPools/triplogix-vercel-staging/providers/vercel-cliente-preview';
const account='triplogix-staging-backend@triplogix-auth-staging.iam.gserviceaccount.com';
const context=new AsyncLocalStorage();

export const workloadIdentityConfigured=(env=process.env)=>env.VERCEL_ENV==='preview'&&env.FIREBASE_PROJECT_ID===projectId;
export function withWorkloadIdentity(handler){
  return function(req,res){
    const token=req.headers?.['x-vercel-oidc-token'];
    return context.run({token:typeof token==='string'?token:'',pending:null},()=>handler(req,res));
  };
}
export async function exchangeFirestoreToken({oidcToken,env=process.env,fetchImpl=fetch}){
  if(!workloadIdentityConfigured(env))throw new Error('WIF sólo disponible en Firebase staging Preview');
  if(typeof oidcToken!=='string'||!oidcToken||oidcToken.length>16384)throw new Error('Token OIDC de Vercel no disponible');
  const sts=await fetchImpl('https://sts.googleapis.com/v1/token',{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({audience,grant_type:'urn:ietf:params:oauth:grant-type:token-exchange',
      requested_token_type:'urn:ietf:params:oauth:token-type:access_token',
      subject_token_type:'urn:ietf:params:oauth:token-type:jwt',subject_token:oidcToken,
      scope:'https://www.googleapis.com/auth/cloud-platform'}),signal:AbortSignal.timeout(8000)
  });
  if(!sts.ok)throw new Error('Google STS rechazó la identidad de Vercel');
  const federated=await sts.json();
  if(typeof federated.access_token!=='string'||!federated.access_token)throw new Error('Respuesta STS inválida');
  const iam=await fetchImpl('https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(account)+':generateAccessToken',{
    method:'POST',headers:{Authorization:'Bearer '+federated.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({scope:['https://www.googleapis.com/auth/datastore'],lifetime:'900s'}),signal:AbortSignal.timeout(8000)
  });
  if(!iam.ok)throw new Error('Google IAM rechazó la cuenta de servicio');
  const credentials=await iam.json();
  if(typeof credentials.accessToken!=='string'||!credentials.accessToken||!(Date.parse(credentials.expireTime)>Date.now()))throw new Error('Credencial temporal inválida');
  return credentials.accessToken;
}
export async function workloadFirestoreToken(){
  if(!workloadIdentityConfigured())throw new Error('WIF sólo disponible en Firebase staging Preview');
  const request=context.getStore();
  if(!request)throw new Error('No hay contexto de solicitud OIDC');
  request.pending??=exchangeFirestoreToken({oidcToken:request.token});
  return request.pending;
}
