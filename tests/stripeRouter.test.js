import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import router from '../api/stripe-router.js';
const rewrites=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8')).rewrites;
const call=async(query,method='GET')=>{let status,body;const res={setHeader(){},status(n){status=n;return this;},json(x){body=x;return this;},end(){return this;}};await router({query,method,headers:{}},res);return {status,body};};
test('nine public Stripe paths map to a single router and webhook remains independent',()=>{assert.equal(rewrites.length,9);for(const r of rewrites){assert.equal(r.destination,'/api/stripe-router?_triplogix_action='+r.source.split('/').at(-1));assert.notEqual(r.source,'/api/stripe/webhook');}});
test('router rejects unknown and repeated action values',async()=>{for(const action of [undefined,'webhook','constructor',['authorize','settle']])assert.equal((await call({_triplogix_action:action})).status,404);});
test('router preserves method guards and never allows production operation',async()=>{const previous=process.env.VERCEL_ENV;try{process.env.VERCEL_ENV='production';assert.equal((await call({_triplogix_action:'authorize'})).status,405);assert.equal((await call({_triplogix_action:'authorize'},'POST')).status,423);}finally{if(previous===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=previous;}});
