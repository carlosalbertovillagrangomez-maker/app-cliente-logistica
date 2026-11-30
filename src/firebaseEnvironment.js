const PROJECT = 'triplogix-auth-staging';
const REQUIRED = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];

// Inicializa una app inerte cuando se solicitó QA con configuración incompleta.
// El arranque muestra el error y no monta listeners, login ni escrituras operativas.
const blockedConfig = {
  apiKey: 'triplogix-qa-configuration-missing',
  authDomain: `${PROJECT}.firebaseapp.com`,
  projectId: PROJECT,
  storageBucket: `${PROJECT}.firebasestorage.app`,
  messagingSenderId: '932126690715',
  appId: '1:932126690715:web:configuration-missing'
};

export function selectFirebaseEnvironment({ requested, staging, production }) {
  if (!requested) return { config: production, usingStaging: false, error: '' };
  const ready = REQUIRED.every(key => typeof staging?.[key] === 'string' && staging[key].trim())
    && staging.projectId === PROJECT
    && staging.authDomain === `${PROJECT}.firebaseapp.com`;
  return {
    config: ready ? staging : blockedConfig,
    usingStaging: true,
    error: ready ? '' : 'No se pudo iniciar el entorno de pruebas. Contacta a administración para completar la configuración.'
  };
}
