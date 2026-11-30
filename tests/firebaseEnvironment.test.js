import test from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { selectFirebaseEnvironment } from '../src/firebaseEnvironment.js';

const production = { projectId: 'sistema-transporte-dec9d', apiKey: 'legacy-public-key' };
const staging = {
  apiKey: 'staging-public-key', authDomain: 'triplogix-auth-staging.firebaseapp.com',
  projectId: 'triplogix-auth-staging', storageBucket: 'staging-bucket',
  messagingSenderId: '932126690715', appId: 'staging-app-id'
};
test('missing QA fields never select the operational project or legacy access', () => {
  for (const key of Object.keys(staging)) {
    for (const value of [undefined, '', '   ']) {
      const result = selectFirebaseEnvironment({ requested: true, staging: { ...staging, [key]: value }, production });
      assert.equal(result.usingStaging, true);
      assert.ok(result.error);
      assert.equal(result.config.projectId, 'triplogix-auth-staging');
      assert.notEqual(result.config.apiKey, production.apiKey);
    }
  }
});
test('an operational project or foreign auth domain cannot masquerade as staging', () => {
  for (const bad of [{ ...staging, projectId: production.projectId }, { ...staging, authDomain: 'foreign.example' }]) {
    assert.ok(selectFirebaseEnvironment({ requested: true, staging: bad, production }).error);
  }
});
test('complete staging configuration is used and existing non-QA releases retain their configuration', () => {
  const qa = selectFirebaseEnvironment({ requested: true, staging, production });
  assert.equal(qa.config, staging);
  assert.equal(qa.error, '');
  assert.equal(selectFirebaseEnvironment({ requested: false, staging: {}, production }).config, production);
});
test('blocked startup can initialize Firebase Auth without contacting the operational project', async () => {
  const result = selectFirebaseEnvironment({ requested: true, staging: {}, production });
  const app = initializeApp(result.config, 'blocked-startup-test');
  try {
    assert.equal(getAuth(app).app.options.projectId, 'triplogix-auth-staging');
    assert.equal(getAuth(app).currentUser, null);
  } finally { await deleteApp(app); }
});
