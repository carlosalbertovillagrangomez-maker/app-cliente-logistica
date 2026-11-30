import test from 'node:test';
import assert from 'node:assert/strict';
import {apiEndpoint,prepareTestCard,requestTestTrip} from '../src/triplogixApi.js';

test('central HTTPS origin preserves contracts and rejects credential/query/path destinations',()=>{
  assert.equal(apiEndpoint('/api/auth-migration/me?role=cliente','auth',{VITE_TRIPLOGIX_API_BASE:'https://qa-api.triplogix.org/'}),'https://qa-api.triplogix.org/api/auth-migration/me?role=cliente');
  assert.equal(apiEndpoint('/api/setup-intent','stripe',{}),'/api/setup-intent');
  for(const base of ['http://example.com','https://user:pass@example.com','https://example.com/path','https://example.com/?token=secret','https://example.com/#x']) {
    assert.throws(()=>apiEndpoint('/api/setup-intent','stripe',{VITE_TRIPLOGIX_API_BASE:base}));
  }
});
const fixture=()=>({auth:{app:{options:{projectId:'triplogix-auth-staging'}},currentUser:{uid:'uid1',emailVerified:true,getIdToken:async()=> 'token-fixture'}},profile:{id:'client1',authUid:'uid1'},staging:true,enabled:true,requestId:'stable-request'});
test('legacy, unverified and operational identities never make a financial request',async()=>{
  for(const alter of [x=>{x.auth.currentUser=null;},x=>{x.auth.currentUser.emailVerified=false;},x=>{x.profile.authUid='other';},x=>{x.auth.app.options.projectId='sistema-transporte-dec9d';},x=>{x.enabled=false;}]) {
    const input=fixture();alter(input);let calls=0;
    await assert.rejects(prepareTestCard({...input,fetcher:async()=>{calls++;}}));assert.equal(calls,0);
  }
});
test('disabled or LIVE config prevents SetupIntent and does not request an ID token',async()=>{
  for(const config of [{sandboxEnabled:false},{sandboxEnabled:true,livemode:true},{sandboxEnabled:true,livemode:false,realChargesEnabled:false,publishableKey:'pk_live_invalid'}]) {
    const input=fixture();input.auth.currentUser.getIdToken=()=>{throw Error('must not request token');};let calls=0;
    await assert.rejects(prepareTestCard({...input,fetcher:async()=>{calls++;return {ok:true,json:async()=>config};}}));assert.equal(calls,1);
  }
});
test('SetupIntent uses verified bearer identity and client ID with stable retry ID, with no redirect or cookies',async()=>{
  const calls=[];
  const result=await prepareTestCard({...fixture(),fetcher:async(url,options)=>{
    calls.push({url,options});return {ok:true,json:async()=>calls.length===1
      ? {sandboxEnabled:true,livemode:false,realChargesEnabled:false,publishableKey:'pk_test_example'}
      : {sandbox:true,customerId:'cus_example',clientSecret:'seti_example_secret_example'}};
  }});
  assert.equal(result.customerId,'cus_example');assert.equal(calls.length,2);
  assert.deepEqual(JSON.parse(calls[1].options.body),{clientId:'client1',requestId:'stable-request'});
  assert.equal(calls[1].options.headers.Authorization,'Bearer token-fixture');
  assert.equal(calls[1].options.redirect,'error');assert.equal(calls[1].options.credentials,'omit');
});
test('trip authorization keeps server contracts, explicit consent, and bound client ID',async()=>{
  const calls=[];
  const {result}=await requestTestTrip({...fixture(),tripId:'trip1',action:'accept-quote',body:{accepted:true,totalCents:10000,clientId:'attacker',tripId:'other'},fetcher:async(url,options)=>{
    calls.push({url,options});return {ok:true,json:async()=>calls.length===1
      ?{sandboxEnabled:true,livemode:false,realChargesEnabled:false,publishableKey:'pk_test_example',currency:'mxn',commissionBps:1000}
      :{amountCents:10000}};
  }});
  assert.equal(result.amountCents,10000);
  assert.deepEqual(JSON.parse(calls[1].options.body),{accepted:true,totalCents:10000,clientId:'client1',tripId:'trip1'});
  let callsBlocked=0;
  await assert.rejects(requestTestTrip({...fixture(),tripId:'trip1',action:'capture',fetcher:async()=>{callsBlocked++;}}));
  assert.equal(callsBlocked,0);
});
