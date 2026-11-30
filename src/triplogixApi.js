/** One build-time API origin for NEUBOX, retaining the existing Preview overrides. */
export function apiEndpoint(path, kind = 'stripe', env = import.meta.env || {}) {
  if (!/^\/api\/[a-z0-9/?=&_%.-]+$/i.test(path) || path.includes('..')) throw new Error('Ruta de API inválida');
  const base = String(env.VITE_TRIPLOGIX_API_BASE || (kind === 'auth'
    ? env.VITE_TRIPLOGIX_AUTH_API_BASE : env.VITE_STRIPE_TEST_API_BASE) || '').trim();
  if (!base) return path;
  const url = new URL(base);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('El servidor de API debe ser un origen HTTPS válido');
  }
  return url.origin + path;
}

/** The legacy phone/session object never authorizes creation of a Stripe customer. */
export async function prepareTestCard({auth, profile, staging, enabled, requestId, endpoint = apiEndpoint, fetcher = fetch}) {
  const user = auth?.currentUser;
  if (!enabled || !staging || auth?.app?.options?.projectId !== 'triplogix-auth-staging') {
    throw new Error('El registro de tarjetas está disponible únicamente en el entorno de pruebas autorizado.');
  }
  if (!user?.emailVerified || profile?.authUid !== user.uid || !profile.id) {
    throw new Error('Inicia sesión con tu identidad Firebase verificada y vincula tu expediente.');
  }
  const configResponse = await fetcher(endpoint('/api/stripe/config'), {cache:'no-store',redirect:'error',credentials:'omit'});
  const config = await configResponse.json();
  if (!configResponse.ok || config.sandboxEnabled !== true || config.livemode !== false || config.realChargesEnabled !== false ||
      !/^pk_test_[A-Za-z0-9]+$/.test(config.publishableKey || '')) {
    throw new Error('El servidor de pagos de prueba todavía no está habilitado.');
  }
  const token = await user.getIdToken(true);
  if (auth.currentUser?.uid !== user.uid) throw new Error('La sesión cambió; vuelve a iniciar sesión.');
  const response = await fetcher(endpoint('/api/setup-intent'), {
    method:'POST', cache:'no-store', redirect:'error', credentials:'omit',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({clientId:profile.id,requestId})
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'No se pudo registrar el método de pago.');
  if (result.sandbox !== true || !/^seti_[A-Za-z0-9]+_secret_[A-Za-z0-9]+$/.test(result.clientSecret || '') ||
      !/^cus_[A-Za-z0-9]+$/.test(result.customerId || '')) throw new Error('Respuesta de Stripe TEST incompatible.');
  return {...result,publishableKey:config.publishableKey};
}

/** Approved trip amounts always come from the authenticated backend. */
export async function requestTestTrip({auth,profile,staging,enabled,tripId,action,body={},endpoint=apiEndpoint,fetcher=fetch}) {
  const user=auth?.currentUser;
  if(!enabled || !staging || auth?.app?.options?.projectId!=='triplogix-auth-staging' || !user?.emailVerified || profile?.authUid!==user.uid)
    throw new Error('Se requiere identidad Firebase de pruebas verificada y expediente vinculado.');
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(tripId || '') || !/^[A-Za-z0-9_-]{1,128}$/.test(profile.id || '') ||
    !['quote','accept-quote','authorize'].includes(action)) throw new Error('Operación de viaje inválida.');
  const configResponse=await fetcher(endpoint('/api/stripe/config'),{cache:'no-store',redirect:'error',credentials:'omit'});
  const config=await configResponse.json();
  if(!configResponse.ok || config.sandboxEnabled!==true || config.livemode!==false || config.realChargesEnabled!==false ||
    config.currency!=='mxn' || config.commissionBps!==1000 || !/^pk_test_[A-Za-z0-9]+$/.test(config.publishableKey || ''))
    throw new Error('Las autorizaciones Stripe TEST todavía no están habilitadas.');
  const token=await user.getIdToken(true);
  if(auth.currentUser?.uid!==user.uid)throw new Error('La sesión cambió; vuelve a iniciar sesión.');
  const path='/api/stripe/'+action+(action==='quote'?'?tripId='+encodeURIComponent(tripId)+'&clientId='+encodeURIComponent(profile.id):'');
  const response=await fetcher(endpoint(path),{method:action==='quote'?'GET':'POST',cache:'no-store',redirect:'error',credentials:'omit',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    ...(action==='quote'?{}:{body:JSON.stringify({...body,tripId,clientId:profile.id})})});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error || 'No se pudo procesar la autorización del viaje.');
  if(result.livemode===true)throw new Error('Respuesta LIVE rechazada.');
  return {result,config};
}
