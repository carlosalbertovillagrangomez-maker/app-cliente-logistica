import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {issueInvite,verifyInvite,signingKey} from '../server/authMigration/invite.js';
import {authMigrationEnabled} from '../server/authMigration/service.js';

const key=crypto.randomBytes(32).toString('base64url');
const profileId='aBcDef1234567890QwEr';
const now=1816970400;

test('invitación legitima contiene rol expediente y correo verificado',()=>{
  const token=issueInvite({role:'cliente',legacyId:profileId,
    email:' Usuario@Ejemplo.COM ',now,ttlSeconds:1800},key);
  const payload=verifyInvite(token,key,{now:now+30});
  assert.equal(payload.role,'cliente');
  assert.equal(payload.legacyId,profileId);
  assert.equal(payload.email,'usuario@ejemplo.com');
  assert.equal(payload.exp,now+1800);
});
test('invitación no contiene contraseña del usuario antiguo',()=>{
  const invite=issueInvite({role:'conductor',legacyId:profileId,email:'d@ejemplo.com',now},key);
  assert.equal(invite.includes('password'),false);
});
test('firma manipulada o clave distinta se rechaza',()=>{
  const invite=issueInvite({role:'conductor',legacyId:profileId,email:'c@ejemplo.com',now},key);
  assert.throws(()=>verifyInvite(invite+'1',key,{now}));
  assert.throws(()=>verifyInvite(invite,crypto.randomBytes(32).toString('base64url'),{now}));
});
test('invitación expirada y emitida para otra fecha se rechaza',()=>{
  const invite=issueInvite({role:'cliente',legacyId:profileId,email:'c@ejemplo.com',now,ttlSeconds:60},key);
  assert.throws(()=>verifyInvite(invite,key,{now:now+61}),/caducada/);
  assert.throws(()=>verifyInvite(invite,key,{now:now-100}),/caducada/);
});
test('impide IDs arbitrarios, roles distintos y claves débiles',()=>{
  assert.throws(()=>issueInvite({role:'administrador',legacyId:profileId,email:'c@ejemplo.com'},key));
  assert.throws(()=>issueInvite({role:'conductor',legacyId:'../rutas',email:'c@ejemplo.com'},key));
  assert.throws(()=>issueInvite({role:'cliente',legacyId:profileId,email:'mal-correo'},key));
  assert.throws(()=>issueInvite({role:'cliente',legacyId:profileId,email:'c@ejemplo.com',ttlSeconds:9999},key));
  assert.throws(()=>signingKey('clave-decifrable'),/32 bytes/);
});
test('producción y falta de bandera impiden invitar desde API',()=>{
  const original={...process.env};
  try{
    process.env.FIREBASE_PROJECT_ID='triplogix-auth-staging-test';
    process.env.VERCEL_ENV='production';process.env.TRIPLOGIX_AUTH_MIGRATION_ENABLED='true';
    assert.equal(authMigrationEnabled(),false);
    process.env.VERCEL_ENV='preview';process.env.TRIPLOGIX_AUTH_MIGRATION_ENABLED='false';
    assert.equal(authMigrationEnabled(),false);
    process.env.TRIPLOGIX_AUTH_MIGRATION_ENABLED='true';
    assert.equal(authMigrationEnabled(),true);
    process.env.FIREBASE_PROJECT_ID='sistema-transporte-dec9d';
    assert.equal(authMigrationEnabled(),false);
    delete process.env.FIREBASE_PROJECT_ID;
    assert.equal(authMigrationEnabled(),false);
  }finally{
    for(const k of ['VERCEL_ENV','TRIPLOGIX_AUTH_MIGRATION_ENABLED','FIREBASE_PROJECT_ID']){
      if(original[k]===undefined)delete process.env[k];else process.env[k]=original[k];
    }
  }
});
