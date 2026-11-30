# Actualización WIF (29/11/2026)

El backend compartido Cliente Preview usa identidad temporal Vercel OIDC → Google STS → IAM Credentials → Firestore. No se genera ni configura una clave privada JSON. La cuenta y proveedor están fijados exclusivamente a triplogix-auth-staging, proyecto 932126690715, pool triplogix-vercel-staging, proveedor vercel-cliente-preview, cuenta triplogix-staging-backend. Conductor consume el backend Cliente; no necesita duplicar credenciales ni endpoints. Requiere OIDC habilitado en Vercel, IAM Credentials y STS habilitados, permiso de suplantación y acceso mínimo Firestore. No activar pagos hasta verificar reglas, datos ficticios y pruebas E2E. Producción y claves Stripe live siguen bloqueadas. La prueba de unidad usa respuestas simuladas; no sustituye una comprobación real.

# Seguridad crítica — SOLO FIREBASE STAGING (actualización 29/11)

El piloto **NO** debe crear identidades ni escribir vínculos en \`sistema-transporte-dec9d\` (Firebase operativo). El panel de acceso seguro queda BLOQUEADO si la app no tiene las SEIS variables de un proyecto Firebase staging distinto y \`VITE_TRIPLOGIX_AUTH_MIGRATION=true\`. El backend rechaza \`FIREBASE_PROJECT_ID=sistema-transporte-dec9d\`, incluso desde Vercel Preview.

Crear primero un proyecto Firebase separado, por ejemplo \`triplogix-staging-...\`, habilitar Email/Password y Firestore, y crear expedientes ficticios sin datos sensibles para probar la migración. Antes de configurar variables del servidor, auditar sus reglas Firestore y negar todo acceso de SDK cliente a colecciones privadas. No copiar datos personales reales a staging sin autorización y controles adecuados.

**Variables de ambas aplicaciones SOLO Vercel Preview**:
- \`VITE_TRIPLOGIX_AUTH_MIGRATION=true\`
- \`VITE_TRIPLOGIX_FIREBASE_STAGING_API_KEY=...\`
- \`VITE_TRIPLOGIX_FIREBASE_STAGING_AUTH_DOMAIN=...\`
- \`VITE_TRIPLOGIX_FIREBASE_STAGING_PROJECT_ID=...\`
- \`VITE_TRIPLOGIX_FIREBASE_STAGING_STORAGE_BUCKET=...\`
- \`VITE_TRIPLOGIX_FIREBASE_STAGING_MESSAGING_SENDER_ID=...\`
- \`VITE_TRIPLOGIX_FIREBASE_STAGING_APP_ID=...\`

**Backend Cliente Vercel Preview**:
- \`FIREBASE_PROJECT_ID\` debe ser el mismo proyecto STAGING, distinto al operativo.
- \`IDENTIDAD_TEMPORAL_WIF (sin variable JSON)\` debe pertenecer al proyecto STAGING.
- \`TRIPLOGIX_AUTH_MIGRATION_ENABLED=true\`, \`TRIPLOGIX_MIGRATION_SIGNING_KEY\` y \`TRIPLOGIX_MIGRATION_ALLOWED_ORIGINS\` según el resto de esta guía.

La configuración Firebase histórica se conserva para las aplicaciones actuales y para operar sin activar el piloto. La creación de identidades reales del proyecto operativo y el corte definitivo del login antiguo requerirán una migración posterior, explícitamente autorizada, con reglas auditadas y plan de recuperación.

---

# TRIPLOGIX - Plan de migración segura de usuarios a Firebase Authentication
Fecha: 29/11/2026. Fase: **piloto en ramas de prueba, sin cambios en producción**.
Aplicaciones: Cliente y Conductor; backend compartido alojado en proyecto Vercel Cliente Preview.
Cambios sobre la rama Stripe Connect de prueba, NO sobre main.

## Objetivo
Conservar IDs, rutas, historial y expedientes existentes en \`clientes/{id}\` y \`conductores/{id}\`. Nunca recrear estas fichas al crear acceso seguro.
Una identidad FirebaseAuth nueva y verificada se vincula a una ficha existente exclusivamente tras comprobación humana por administración y una invitación criptográfica de 30 minutos, destinada a ese correo y rol. La invitación se puede usar una sola vez POR EXPEDIENTE mediante escrituras Firestore atómicas.

**Los inicios de sesión históricos por teléfono + contraseña en Firestore siguen presentes en esta rama sólo para evitar romper viajes durante desarrollo. Esos accesos NO autentican pagos ni registros bancarios. No publicar esta fase sin deshabilitar luego el login inseguro y sin completar reglas Firestore.**

## Auditoría del sistema existente
- Cliente y Conductor guardan \`password\` en texto claro en Firestore y \`client_session\`/\`driver_session\` en localStorage. El perfil Cliente permite ver y editar password como texto. Conductor permite restablecer password antiguo. No se permite reutilizar esas contraseñas, convertirlas a FirebaseAuth ni importarlas de forma insegura.
- El operador/cliente pueden modificar directamente perfiles y rutas mediante Firebase SDK. El campo \`clientId\` del viaje no es comprobación de propiedad hasta proteger su creación por reglas o backend.
- El historial y los IDs operativos son la fuente a conservar, no las contraseñas.
- El proyecto Firebase configurado en las apps: \`sistema-transporte-dec9d\`.
- Los PR de Stripe actuales quedan en borrador y rechazan Production y sk_live. La habilitación de cuentas Connect se desbloqueará únicamente al finalizar seguridad de Firestore.

## Código incorporado
**Cliente y Conductor:**
- \`src/firebase.js\`: FirebaseAuth inicializado.
- \`src/SecureMigrationAccess.jsx\`: panel de prueba tras bandera VITE_TRIPLOGIX_AUTH_MIGRATION=true. Alta FirebaseAuth email/password NUEVA (mínimo 12), correo verificado, restauración de identidad verificada y vinculación mediante invitación temporal.
- \`src/App.jsx\`: integración visual en pantalla de acceso; al vincular restaura expediente original y sus viajes sin duplicar. Cerrar sesión en la app desconecta también Firebase Auth.
- Sin bandera, la aplicación mantiene el funcionamiento anterior y no muestra el panel.

**Backend servidor solamente en proyecto Cliente:**
- \`server/authMigration/invite.js\`: firma HMAC SHA-256, payload role+legacyId+correo+vigencia+nonce, 30 min por defecto.
- \`server/authMigration/service.js\`: requiere verificación criptográfica JWT Firebase Auth (email_verified=true), rol, correo y firma de invitación. Obtiene la ficha existente en servidor, rechaza inactivos y conductores sin aprobación. Crea ambos documentos en una **misma transacción atómica Firestore Commit** con precondiciones exists:false:
  - \`stripeIdentityBindings/{firebaseUid}\` contiene status=verified y clientId o driverId, accesible al backend de Stripe.
  - \`stripeLegacyLinks/{rol}_{idExpediente}\` impide re-vincular esa ficha a otro FirebaseUid.
- \`GET /api/auth-migration/me?role=cliente|conductor\`: restaura perfil sin devolver password, hashes, tokens ni identificadores de Stripe.
- \`POST /api/auth-migration/claim\`: reclama invitación para un FirebaseUid con correo verificado y restaura perfil.
- \`scripts/create-auth-migration-invite.mjs\`: generación local por administrador DESPUÉS de verificar identidad, sin exponer secretos en GitHub.
- CORS restringido explícitamente a orígenes de Preview.
- API bloqueada fuera de Vercel Preview o sin TRIPLOGIX_AUTH_MIGRATION_ENABLED=true.
- La clave de firma jamás va a apps, URLs o repo.

## CONFIGURACIÓN QUE DEBE HACER EL PROPIETARIO (no realizada)
1. Firebase Console → proyecto \`sistema-transporte-dec9d\` → Authentication → Sign-in method → habilitar **Correo electrónico/contraseña**, configurar plantillas de verificación. Revisar dominios autorizados, incluyendo previews realmente utilizados. Hacerlo con cuidado: el Firebase existente también se usa en producción.
2. Firestore Rules: auditar las REGLAS REALES antes de cualquier prueba con vinculación. Las colecciones \`stripeIdentityBindings\`, \`stripeLegacyLinks\`, \`stripeConnectDrivers\`, \`stripeCustomers\`, \`stripeOrders\`, \`stripeWebhookEvents\` deben ser **INACCESIBLES** para Firestore Client SDK. REVISAR todas las coincidencias de reglas: las denegaciones \`allow ...: if false\` NO prevalecen sobre reglas permisivas superpuestas. Quitar o restringir catch-all. Ejemplo meramente orientativo (NO aplicar sin auditoría):
   \`\`\`
   match /stripeIdentityBindings/{id} { allow read, write: if false; }
   match /stripeLegacyLinks/{id} { allow read, write: if false; }
   match /stripeConnectDrivers/{id} { allow read, write: if false; }
   match /stripeCustomers/{id} { allow read, write: if false; }
   match /stripeOrders/{id} { allow read, write: if false; }
   match /stripeWebhookEvents/{id} { allow read, write: if false; }
   \`\`\`
   Si existe \`match /{document=**} {allow read, write: if true}\`, QUITAR ESA APERTURA y diseñar reglas específicas. Probar en Emulator y Rules Playground.
3. Configurar exclusivamente el proyecto Cliente Vercel PREVIEW:
   - \`TRIPLOGIX_AUTH_MIGRATION_ENABLED=true\`
   - \`TRIPLOGIX_MIGRATION_SIGNING_KEY\`: secreto aleatorio de 32 bytes representado en base64url. Generar en PowerShell con Node:
     \`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"\`
   - \`TRIPLOGIX_MIGRATION_ALLOWED_ORIGINS\`: URL exacta de Preview del Conductor (y de Cliente si aplica), separados por coma. No usar '*'.
   - \`FIREBASE_PROJECT_ID=sistema-transporte-dec9d\`
   - \`IDENTIDAD_TEMPORAL_WIF (sin variable JSON)\`: cuenta de servicio de permisos mínimos, nunca publicar.
   - \`VITE_TRIPLOGIX_AUTH_MIGRATION=true\` para mostrar panel.
   - No configurar claves live de Stripe.
4. Conductor Vercel PREVIEW:
   - \`VITE_TRIPLOGIX_AUTH_MIGRATION=true\`
   - \`VITE_TRIPLOGIX_AUTH_API_BASE=https://URL_PREVIEW_CLIENTE\` (mismo backend).
   - \`VITE_TRIPLOGIX_STRIPE_SANDBOX\` sigue independiente y desactivado hasta el siguiente paso.

## Emitir invitaciones (operador)
1. Verificar identidad de la persona y acceso legítimo a su expediente, por medios independientes del login viejo (expediente, documentación o validación presencial).
2. Ubicar ID REAL de \`clientes/{id}\` o \`conductores/{id}\` en Firestore. NO usar nombre o teléfono como ID.
3. En copia local del repositorio Cliente, usar PowerShell:
   \`\`\`powershell
   cd C:\Users\Carlo\app-cliente-logistica
   git fetch origin
   git switch feature/firebase-auth-identity-pilot-2026-11-29
   $env:TRIPLOGIX_MIGRATION_SIGNING_KEY = "<secreto-local-identico-al-de-Vercel-Preview>"
   node scripts/create-auth-migration-invite.mjs cliente <ID_REAL_FIRESTORE> correo_verificado@ejemplo.com
   Remove-Item Env:\TRIPLOGIX_MIGRATION_SIGNING_KEY
   \`\`\`
4. Compartir invitación mediante canal privado a ese usuario. Caduca en 30 min; no pegarla en chats públicos, documentos ni screenshots.
5. Usuario abre app Preview, pulsa «Acceso seguro Firebase · Piloto de migración», crea correo y contraseña NUEVA, confirma el correo desde su bandeja, regresa a la app, pulsa «Ya verifiqué», pega la invitación y confirma.
6. El servidor crea el vínculo seguro y devuelve la misma ficha. Cerrar y abrir la app para revisar que \`/me\` restaure el expediente correcto. Probar no contaminación entre Cliente y Conductor.

## Control de calidad y rollback
- \`npm ci\` + \`npm run build\` para ambos repos.
- \`node --test tests/stripeAuthMigration.test.js tests/stripeConnectQuote.test.js\` en Cliente; lint de componentes.
- QA de personas preexistentes con y sin correo, conductor pendiente (no migrar), correo no verificado, token vencido/falsificado, otro UID intentando tomar mismo expediente, cambio de rol, sesión heredada y regreso al app sin perder rutas. No usar cuentas reales sin autorización.
- Rollback: desactivar bandera Preview, sin borrar documentos históricos ni identidades.
- Antes del corte a PRODUCCIÓN: inventario de usuarios, verificación de identidad masiva, cierre total de sesiones heredadas y credenciales en Firestore, retirada de campos \`password\` con migración auditada, reglas Firestore estrictas, pruebas Android y Firebase Authentication. Ninguno de estos pasos se ha ejecutado aquí.

## Riesgos pendientes
- Las reglas reales Firestore no están en los repos GitHub disponibles. No podemos asumir que son seguras; **no activar el piloto financiero** hasta revisarlas y aplicar las restricciones.
- El backend de migración necesita cuenta de servicio y claves PREVIEW; aún no configuradas.
- La pantalla operativa legacy sigue aceptando teléfono/password; sólo se ha preparado un camino paralelo. No es una migración global finalizada.
- Correo verificado + invitación de administración protege contra vinculación accidental, pero no sustituye un plan de recuperación, monitoreo, MFA y revocación de dispositivos para producción.
- Si un usuario ya es conductor y cliente con el mismo correo, la versión piloto crea un único vínculo por UID: usar identidad distinta o ampliar formalmente a múltiples roles, con aprobación.
- El backend debe recibir CORS correcto en web/Capacitor; Android QA con dominios y redirecciones reales está pendiente.
