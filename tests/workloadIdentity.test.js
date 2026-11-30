import test from 'node:test';
import assert from 'node:assert/strict';
import {exchangeFirestoreToken,workloadIdentityConfigured,workloadFirestoreToken,withWorkloadIdentity} from '../server/stripe/workloadIdentity.js';
const env={VERCEL_ENV:'preview',FIREBASE_PROJECT_ID:'triplogix-auth-staging'};
const ok=data=>({ok:true,json:async()=>data});

test('intercambia OIDC por credencial temporal de la cuenta staging',async()=>{
  const calls=[];
  const fetchImpl=async(url,opts)=>{
    calls.push({url,opts});
    return calls.length===1?ok({access_token:'federated-test'}):ok({accessToken:'datastore-test',expireTime:new Date(Date.now()+900000).toISOString()});
  };
  assert.equal(await exchangeFirestoreToken({oidcToken:'test-oidc',env,fetchImpl}),'datastore-test');
  assert.equal(calls.length,2);
  assert.equal(calls[0].url,'https://sts.googleapis.com/v1/token');
  assert.equal(calls[0].opts.body.get('subject_token'),'test-oidc');
  assert.match(calls[0].opts.body.get('audience'),/932126690715.*vercel-cliente-preview$/);
  assert.match(calls[1].url,/triplogix-staging-backend%40triplogix-auth-staging\.iam\.gserviceaccount\.com:generateAccessToken$/);
  assert.deepEqual(JSON.parse(calls[1].opts.body),{scope:['https://www.googleapis.com/auth/datastore'],lifetime:'900s'});
});
test('bloquea producción, proyecto operativo y token ausente antes de llamar Google',async()=>{
  let calls=0;const fetchImpl=async()=>{calls++;return ok({});};
  for(const bad of [{...env,VERCEL_ENV:'production'},{...env,FIREBASE_PROJECT_ID:'sistema-transporte-dec9d'}]){
    assert.equal(workloadIdentityConfigured(bad),false);
    await assert.rejects(exchangeFirestoreToken({oidcToken:'x',env:bad,fetchImpl}));
  }
  await assert.rejects(exchangeFirestoreToken({oidcToken:'',env,fetchImpl}));
  assert.equal(calls,0);
});
test('STS rechazado no intenta suplantar cuenta de servicio',async()=>{
  let calls=0;
  await assert.rejects(exchangeFirestoreToken({oidcToken:'x',env,fetchImpl:async()=>{calls++;return {ok:false};}}),/STS/);
  assert.equal(calls,1);
});
test('rechaza respuestas IAM fallidas o vencidas',async()=>{
  for(const reply of [{ok:false},ok({accessToken:'x',expireTime:'2000-01-01T00:00:00Z'})]){
    let calls=0;
    await assert.rejects(exchangeFirestoreToken({oidcToken:'x',env,fetchImpl:async()=>++calls===1?ok({access_token:'federated'}):reply}));
    assert.equal(calls,2);
  }
});
test('aisla tokens por solicitud concurrente y reutiliza credencial sólo dentro de una solicitud',async()=>{
  const previous={VERCEL_ENV:process.env.VERCEL_ENV,FIREBASE_PROJECT_ID:process.env.FIREBASE_PROJECT_ID};
  const originalFetch=globalThis.fetch;let calls=0;
  try{
    Object.assign(process.env,env);
    globalThis.fetch=async(url,opts)=>{
      calls++;
      if(url.includes('sts.googleapis.com'))return ok({access_token:opts.body.get('subject_token')});
      return ok({accessToken:opts.headers.Authorization.slice(7),expireTime:new Date(Date.now()+900000).toISOString()});
    };
    const handler=withWorkloadIdentity(async()=>Promise.all([workloadFirestoreToken(),workloadFirestoreToken()]));
    const result=await Promise.all([handler({headers:{'x-vercel-oidc-token':'a'}},{}),handler({headers:{'x-vercel-oidc-token':'b'}},{})]);
    assert.deepEqual(result,[['a','a'],['b','b']]);assert.equal(calls,4);
    await assert.rejects(workloadFirestoreToken(),/contexto/);
  }finally{
    globalThis.fetch=originalFetch;
    for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
});
