import test, { before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, where, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

// No se permite que estas pruebas apunten a Google Cloud ni a expedientes reales.
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host || !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) {
  throw new Error('Inicia primero el emulador local Firestore. No se probará contra un proyecto remoto.');
}
const [hostname, port] = host.split(':');
let env;
const dbFor = (uid, claims = {}) => env.authenticatedContext(uid, {
  email: `${uid}@example.invalid`, email_verified: true, ...claims
}).firestore();
const privateCollections = [
  'clientes', 'conductores', 'stripeIdentityBindings', 'stripeLegacyLinks',
  'stripeConnectDrivers', 'stripeCustomers', 'stripeOrders', 'stripeWebhookEvents',
  'stripeOperations', 'futurePrivateCollection'
];
const seed = async (path, data) => env.withSecurityRulesDisabled(async ctx => {
  await setDoc(doc(ctx.firestore(), path), data);
});

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-triplogix-security',
    firestore: {
      host: hostname, port: Number(port),
      rules: await readFile(new URL('./firestore.staging.rules', import.meta.url), 'utf8')
    }
  });
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    const records = {
      'stripeIdentityBindings/client-a': { status: 'verified', clientId: 'profile-a' },
      'stripeIdentityBindings/client-b': { status: 'verified', clientId: 'profile-b' },
      'stripeIdentityBindings/driver-a': { status: 'verified', driverId: 'driver-profile-a' },
      'stripeIdentityBindings/driver-b': { status: 'verified', driverId: 'driver-profile-b' },
      'clientes/profile-a': { authUid: 'client-a', status: 'Activo', name: 'Cliente de prueba' },
      'clientes/profile-b': { authUid: 'client-b', status: 'Activo', name: 'Cliente de prueba' },
      'conductores/driver-profile-a': { authUid: 'driver-a', status: 'Aprobado' },
      'conductores/driver-profile-b': { authUid: 'driver-b', status: 'Aprobado' },
      'rutas/trip-a': { clientId: 'profile-a', client: 'Cliente de prueba', driverId: 'driver-profile-a', ofertaPara: '', status: 'Aceptada' },
      'rutas/trip-b': { clientId: 'profile-b', client: 'Cliente de prueba', driverId: 'driver-profile-b', ofertaPara: '', status: 'Aceptada' },
      'rutas/offer-a': { clientId: 'profile-a', driverId: '', ofertaPara: 'driver-profile-a', ofertaEstado: 'Pendiente', status: 'Pendiente' },
      'tripDriverViews/trip-a': { name: 'Conductor ficticio', vehicleModel: 'Vehículo QA', vehiclePlate: 'QA-001' }
    };
    await Promise.all(Object.entries(records).map(([path, data]) => setDoc(doc(db, path), data)));
    await Promise.all(privateCollections.filter(c => !['clientes', 'conductores', 'stripeIdentityBindings'].includes(c))
      .map(c => setDoc(doc(db, c, 'private'), { fixture: true })));
  });
});
after(async () => { await env?.cleanup(); });

test('anonymous, unverified and unlinked users cannot read trips', async () => {
  for (const db of [env.unauthenticatedContext().firestore(), dbFor('client-a', { email_verified: false }), dbFor('stranger')]) {
    await assertFails(getDoc(doc(db, 'rutas/trip-a')));
  }
});
test('client queries use immutable profile ID, even when two clients share a name', async () => {
  const db = dbFor('client-a');
  const result = await assertSucceeds(getDocs(query(collection(db, 'rutas'), where('clientId', '==', 'profile-a'))));
  assert.deepEqual(result.docs.map(d => d.id).sort(), ['offer-a', 'trip-a']);
  await assertFails(getDocs(query(collection(db, 'rutas'), where('client', '==', 'Cliente de prueba'))));
  await assertFails(getDoc(doc(db, 'rutas/trip-b')));
  await assertFails(getDocs(collection(db, 'rutas')));
});
test('driver can query assigned trips and addressed offers, and cannot inspect other trips', async () => {
  const db = dbFor('driver-a');
  assert.equal((await assertSucceeds(getDocs(query(collection(db, 'rutas'), where('driverId', '==', 'driver-profile-a'))))).size, 1);
  assert.equal((await assertSucceeds(getDocs(query(collection(db, 'rutas'), where('ofertaPara', '==', 'driver-profile-a'), where('ofertaEstado', '==', 'Pendiente'))))).size, 1);
  await assertFails(getDoc(doc(db, 'rutas/trip-b')));
  await assertFails(getDocs(collection(db, 'rutas')));
});
test('suspended or mismatched client profile loses trip access', async () => {
  const db = dbFor('client-a');
  await seed('clientes/profile-a', { authUid: 'client-a', status: 'Inactivo' });
  await assertFails(getDoc(doc(db, 'rutas/trip-a')));
  await seed('clientes/profile-a', { authUid: 'someone-else', status: 'Activo' });
  await assertFails(getDoc(doc(db, 'rutas/trip-a')));
});
test('unapproved or mismatched driver profile loses assigned-trip access', async () => {
  const db = dbFor('driver-a');
  await seed('conductores/driver-profile-a', { authUid: 'driver-a', status: 'Pendiente' });
  await assertFails(getDoc(doc(db, 'rutas/trip-a')));
  await seed('conductores/driver-profile-a', { authUid: 'someone-else', status: 'Aprobado' });
  await assertFails(getDoc(doc(db, 'rutas/trip-a')));
});
test('revoked binding denies queries with an otherwise valid authentication token', async () => {
  await seed('stripeIdentityBindings/client-a', { status: 'revoked', clientId: 'profile-a' });
  await assertFails(getDoc(doc(dbFor('client-a'), 'rutas/trip-a')));
});
test('only a verified boolean admin claim can list operational trips', async () => {
  await assertSucceeds(getDocs(collection(dbFor('admin', { admin: true }), 'rutas')));
  for (const claims of [{ admin: 'true' }, { role: 'admin' }, { admin: true, email_verified: false }]) {
    await assertFails(getDocs(collection(dbFor('impostor', claims), 'rutas')));
  }
});
test('client reads the sanitized driver view for its trip, never the full driver profile', async () => {
  await assertSucceeds(getDoc(doc(dbFor('client-a'), 'tripDriverViews/trip-a')));
  await assertFails(getDoc(doc(dbFor('client-b'), 'tripDriverViews/trip-a')));
  await assertFails(getDocs(collection(dbFor('client-a'), 'tripDriverViews')));
  await assertFails(getDoc(doc(dbFor('client-a'), 'conductores/driver-profile-a')));
});
for (const name of privateCollections) {
  test(`private SDK collection remains inaccessible: ${name}`, async () => {
    const id = name === 'clientes' ? 'profile-a' : name === 'conductores' ? 'driver-profile-a' : name === 'stripeIdentityBindings' ? 'client-a' : 'private';
    for (const db of [env.unauthenticatedContext().firestore(), dbFor('client-a'), dbFor('driver-a'), dbFor('admin', { admin: true })]) {
      await assertFails(getDoc(doc(db, name, id)));
      await assertFails(getDocs(collection(db, name)));
      await assertFails(setDoc(doc(db, name, id), { status: 'verified', admin: true }));
    }
  });
}
test('no SDK role can fabricate, alter, delete a trip or forge a sanitized driver view', async () => {
  for (const db of [dbFor('client-a'), dbFor('driver-a'), dbFor('admin', { admin: true })]) {
    await assertFails(setDoc(doc(db, 'rutas/fake'), { clientId: 'profile-a', driverId: 'driver-profile-a' }));
    await assertFails(updateDoc(doc(db, 'rutas/trip-a'), { clientId: 'profile-b', status: 'Finalizado', amountCents: 1 }));
    await assertFails(deleteDoc(doc(db, 'rutas/trip-a')));
    await assertFails(setDoc(doc(db, 'tripDriverViews/trip-a'), { name: 'Impostor' }));
  }
});
