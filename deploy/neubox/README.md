# TRIPLOGIX — backend PHP para NEUBOX, exclusivamente QA

Continúa el commit Cliente `6a7a26902c8daa99ef23dd3bc8dce7053588b81c` y traslada sus contratos de autenticación, tarifas y Connect. No sustituye las aplicaciones ni su publicación Android. **No permite Stripe LIVE ni Firebase operativo**, aunque se cambie la configuración. El host admitido es `qa-api.triplogix.org`.

## Estado observado el 29–30 de noviembre de 2026, hora de Ciudad de México

- Cuenta cPanel `portalic`, dominio TRIPLOGIX `/home/portalic/triplogix.org`, IP mostrada `198.59.144.167`.
- No se expusieron Setup Node.js App, Application Manager ni Terminal en el catálogo completo de herramientas. No se inició ningún proceso Node persistente.
- Subdominio QA creado con raíz **`/home/portalic/triplogix-qa-api/public`**. Let’s Encrypt solicitado sin costo; cPanel confirmó AutoSSL Domain Validated, con vencimiento el **28 de febrero de 2027**.
- Carpeta **`/home/portalic/triplogix-private`**, fuera de las raíces web enumeradas, con permisos **0700** confirmados.
- Respaldo anterior al primer despliegue QA: `triplogix-private/QA_RESPALDO_ANTES_20261129.zip`, 2.55 KB confirmado en cPanel. Se leyó el `.htaccess` inicial y se conservó íntegro su bloque de registro de errores; no se modificó la configuración global de PHP.
- Firebase staging: Firestore `(default)` en `nam5`, vacío; Authentication sin usuarios, proveedor correo/contraseña habilitado. Reglas reales observadas: denegación total `allow read, write: if false` dentro de `match /{document=**}`. Ninguna regla fue publicada o debilitada.
- Tras autorización explícita adicional del propietario, se creó `api.triplogix.org` con raíz `/home/portalic/triplogix-api/public`. Certificado gratuito AutoSSL Domain Validated hasta el 28 de febrero de 2027; HTTPS verificado. La raíz está vacía y responde 403. No se instaló ni activó la aplicación financiera de producción.
- Registros A de `qa-api.triplogix.org` y `api.triplogix.org`: `198.59.144.167`, TTL 14400. Se verificaron en Zone Editor y mediante resolución HTTPS. No se editaron nameservers ni registros de correo existentes; cPanel generó los registros auxiliares de los nuevos subdominios.
- Los dos Preview de Vercel existentes estaban READY. Esta comprobación no equivale a una prueba de cobro, identidad ni conciliación.
- Primer paquete desplegado y verificado en cPanel: `TRIPLOGIX_NEUBOX_QA_20261129.zip`, SHA-256 `6c2fc970477d56250b5810a773dc680f1994d5aa52914e0a0792229108a9ff60`. La carga alcanzó 100% y la extracción confirmó los 14 archivos de aplicación y el manifiesto. Los archivos PHP de `src/` conservaron permisos 0600.
- [Salud HTTPS](https://qa-api.triplogix.org/api/health): `status: ok`, `environment: qa`, `realChargesEnabled: false`, `paymentsEnabled: false`.
- [Diagnóstico en NEUBOX](https://qa-api.triplogix.org/api/diagnostics): `runtimeReady: true`, `outboundHttps.google: true`, `outboundHttps.stripe: true`, `privateStorageReady: true`. Se verificó desde el navegador, sin excepciones TLS. Google respondió al recurso público de certificados y Stripe rechazó correctamente una consulta sin credenciales; esto verifica transporte HTTPS, no permisos IAM ni acceso autenticado a la cuenta Stripe.
- [Configuración pública](https://qa-api.triplogix.org/api/stripe/config): `sandboxEnabled: false`, `livemode: false`, clave pública vacía. No se cargó ningún secreto, access token ni invitación.

- Versión QA actual desplegada: `neubox-qa-2026-11-29-v2`. Paquete `TRIPLOGIX_NEUBOX_QA_V2_20261129.zip`, SHA-256 `06d13971293080fbd60fc67ae808246eed7c97a7cd33f95fe046063c4f6a3683`. Respaldo V1 confirmado: `triplogix-private/QA_RESPALDO_V1_20261129.zip`, 30 KB. Salud/diagnóstico V2 correctos, lectura anónima de orden rechazada y fuente PHP inaccesible por HTTP.
- Configuración privada QA instalada con 0600, sin credenciales, seis orígenes HTTPS exactos y banderas de servidor apagadas.

## Distribución y configuración

Solo `public/` es accesible por HTTP. `src/` y `QA_MANIFEST.json` quedan fuera de esa raíz. El paquete no contiene configuración privada, credenciales, datos de usuarios ni dependencias de otros sitios.

La aplicación lee `/home/portalic/triplogix-private/qa/config.php`, **0600**. Usar `config.example.php` como referencia; todas las operaciones quedan bloqueadas por defecto. Una visita a salud crea únicamente el directorio privado QA, con 0700, si falta.

Para QA se admite **solo un access token temporal de Google**, emitido para la cuenta staging existente, con duración máxima de **900 segundos**, en `google-token.json` privado, 0600. Formato:

```json
{
  "project_id": "triplogix-auth-staging",
  "service_account": "triplogix-staging-backend@triplogix-auth-staging.iam.gserviceaccount.com",
  "issued_at": 0,
  "expires_at": 0,
  "access_token": ""
}
```

El ejemplo está deliberadamente vacío e inválido. El token debe tener los scopes de Datastore e Identity Toolkit (o cloud-platform) y los permisos mínimos correspondientes a lectura de identidad y acceso servidor a Firestore. No se emiten tokens desde este paquete ni se reutiliza OIDC de Vercel. Nunca introducir secretos en chat, GitHub, URLs ni carpetas web.

El archivo temporal requiere renovación manual; **no es una solución de autenticación desatendida para producción**. Un mecanismo definitivo requiere verificar la identidad nativa disponible en NEUBOX. Si hace falta una clave de servidor, se debe presentar el diseño y obtener aprobación explícita antes de generarla. No hay soporte oculto para cargar claves permanentes en este paquete.

## Controles del backend

- Firebase RS256, audiencia/issuer staging, firma de Google, tiempo de autenticación, correo verificado y consulta del estado actual de cuenta; rechaza usuarios revocados o deshabilitados. El rol administrador se verifica también contra las custom claims actuales.
- Vínculos UID/expediente privados; invitación HMAC compatible con JavaScript; vinculación de expediente y propiedad con commit atómico y precondiciones. Se conserva el ID y se eliminan secretos de la respuesta, incluso anidados.
- Firestore REST: toda escritura es create-only o condicional a `updateTime`. No hay PATCH financiero incondicional.
- Total del cliente inalterado, moneda MXN, 10% sobre lo capturado. Transferencia = capturado − 10% − comisión **real** de `balance_transaction.fee`. No se liquida con la estimación de la cotización.
- PaymentIntent con captura manual, confirmación de tarjeta/3DS mediante Stripe en el frontend; aprobación humana de tarifa inicial y final, sin captura superior a la autorización.
- Cuenta Connect MX de TEST con capacidades vigentes; vínculo privado del conductor. Cargos y transferencias separados. La respuesta de transferencia nunca declara completado un depósito bancario.
- Webhook HMAC sobre bytes originales, tolerancia temporal de 300 s, consulta del estado actual y commit atómico de evento + orden. Duplicados y eventos tardíos no retroceden liquidaciones ni liberan retenciones.
- Operaciones Stripe con clave de idempotencia durable, huella de parámetros y bloqueo por orden. Una operación incierta de más de 23 horas requiere conciliación; no se repite tras la posible expiración de la clave de Stripe.
- Reembolsos y reversiones separados, con plan de recuperación expresamente revisado por administrador. Si se reembolsa al cliente pero falla la reversión, se informa recuperación pendiente; no se vuelve a reembolsar. Los costos de reembolso y las disputas quedan retenidos para conciliación. No se crea deuda del conductor ni débito bancario sin política aprobada.
- CORS por origen exacto, límites de tamaño/tiempo, HTTPS con validación de certificado y sin redirecciones de proveedores. Respuestas públicas sin claves, tokens, versiones PHP ni rutas privadas. Diagnóstico externo cacheado una hora.

## Contratos HTTP

Cliente y Conductor aceptan ahora `VITE_TRIPLOGIX_API_BASE=https://qa-api.triplogix.org` como origen común. Se mantienen los overrides anteriores para compatibilidad con Preview. El origen debe usar HTTPS y no puede incluir credenciales, ruta, query ni fragmento. Los requests de identidad rechazan redirecciones y no envían cookies.

La billetera Cliente solicita un SetupIntent con `Bearer` de Firebase, ID de expediente vinculado y request ID estable. La clave pública TEST procede del backend y ya no está fijada en el código. Stripe.js confirma la tarjeta; el navegador no escribe `stripeCustomerId`, `paymentMethodId` ni estados financieros con el SDK Firestore. Para el viaje seleccionado, la pantalla consulta la tarifa aprobada del servidor, exige consentimiento por el total exacto, solicita la autorización y usa `confirmCardPayment`, con 3DS administrado por Stripe. No captura ni liquida desde el navegador.

El Despachador incluye una pantalla financiera TEST en su propio repositorio, bajo bandera apagada. Usa una instancia Firebase staging nombrada, identidad con custom claim `admin` y estas APIs para consulta de orden, aprobación inicial/final, captura, liquidación, cancelación, reembolso y reversión. Cuando esa pantalla se habilita para QA, no se montan los listeners ni las asignaciones automáticas del portal heredado. No se concede el rol desde la interfaz. Ambos flujos necesitan pruebas integrales reales antes de habilitarse.

Se configuraron las seis variables públicas Firebase staging y el origen central exclusivamente para las nuevas ramas Preview de los tres proyectos. Las banderas de interfaz QA se activaron solo en esas ramas; Production y las banderas de servidor permanecen sin activar. La plantilla `.env.neubox-qa.example` mantiene sus valores apagados. Los tres redeploy finalizaron READY y devolvieron HTTP 200 al acceso autenticado mediante Vercel; esto no es una prueba interactiva de identidad o pagos.

Preview verificados:

- Cliente: https://app-cliente-9b80zjx98-carlos-villagrans-projects.vercel.app/
- Conductor: https://app-conductor-logistica-p0g3m2zho-carlos-villagrans-projects.vercel.app/
- Despachador: https://sistema-transporte-iru13clt9-carlos-villagrans-projects.vercel.app/

| Ruta | Método | Control |
| --- | --- | --- |
| `/api/health`, `/` | GET | Salud sin operación financiera |
| `/api/diagnostics` | GET | Runtime y HTTPS saliente, sin información sensible |
| `/api/stripe/config` | GET | Estado TEST; LIVE siempre false |
| `/api/stripe/quote-preview` | POST | Contrato de estimación anterior; no crea una orden |
| `/api/auth-migration/me` | GET | Firebase verificado + vínculo privado |
| `/api/auth-migration/claim` | POST | Firebase verificado + invitación HMAC |
| `/api/setup-intent` | POST | Cliente vinculado; Stripe SetupIntent real de TEST |
| `/api/stripe/approve-quote` | POST | Administrador financiero |
| `/api/stripe/quote` | GET | Cotización aprobada del cliente vinculado |
| `/api/stripe/order` | GET | Consulta de conciliación por administrador; campos permitidos explícitamente |
| `/api/stripe/accept-quote` | POST | Cliente y consentimiento de precio exacto |
| `/api/stripe/authorize` | POST | Cliente, tarifa aceptada, conductor verificado |
| `/api/stripe/approve-final`, `/capture`, `/settle` | POST | Administrador financiero y precondiciones |
| `/api/stripe/cancel` | POST | Cliente propietario o administrador; viaje cancelado |
| `/api/stripe/connect-onboard` | POST | Conductor vinculado y aprobado |
| `/api/stripe/driver-status` | GET | Conductor vinculado |
| `/api/stripe/refund`, `/reverse-transfer` | POST | Plan revisado, administrador e idempotencia |
| `/api/stripe/webhook` | POST | Firma Stripe TEST; sin autenticación de usuario |

Refund requiere `tripId`, `requestId` estable, `reviewedPlan:true`, `amountCents` y `reverseTransferCents` explícitos. Reverse-transfer requiere esos campos de revisión y `amountCents`; el ID real de transferencia siempre sale del registro privado, nunca de una cuenta suministrada por el solicitante.

## Pruebas y límites

```sh
node deploy/neubox/tests/parity.mjs
node deploy/neubox/tests/http-smoke.mjs
```

CI PHP 8.4/8.5 pasó con 19 escenarios offline y 12 verificaciones HTTP. La continuación del 30 de noviembre resolvió los errores de lint general en las tres aplicaciones. Pasan 35 pruebas Node Cliente, 13 de Conductor y 87 de Despachador; las tres aplicaciones compilan. Permanecen advertencias de dependencias de hooks (1, 10 y 6), sin reglas de seguridad deshabilitadas. Los hallazgos de la auditoría operativa se documentaron privadamente; LIVE sigue técnicamente bloqueado hasta completar las pruebas y la migración.

Las dependencias se actualizaron y los tres `npm audit` completos devolvieron **0 vulnerabilidades** el 30 de noviembre. Capacitor Android/Core usa 8.6.3, Assets 4.0.0; gRPC se fija a una versión 1.x corregida mediante `overrides` y SheetJS del Despachador se obtiene del tarball oficial 0.20.3. Los workflows QA verifican auditoría, tests, lint y build; Cliente y Conductor incorporan compilación Android sin publicación ni APK distribuible. Las actualizaciones nativas todavía necesitan pruebas en dispositivo.

Si se solicita el piloto con variables Firebase incompletas o un proyecto/dominio incompatible, Cliente y Conductor bloquean su arranque y nunca seleccionan el proyecto operativo como fallback. Se añadió una política limitada de lectura Staging, con **19 escenarios Emulator correctos**, en `security/`; todavía no fue publicada. Cliente consulta viajes por `clientId` y la vista saneada del conductor por viaje. Esta política no habilita las escrituras operativas heredadas: ver `security/README.md`.

`PHP_BINARY` permite seleccionar PHP CLI. Los escenarios usan transporte y repositorio de prueba: comprueban contratos, criptografía y fallos, **no constituyen pruebas integrales contra una cuenta Stripe ni contra Google Cloud**. La prueba de paridad utiliza directamente `src/stripeConnectQuote.js` y las invitaciones emitidas por `server/authMigration/invite.js`.

Pendientes antes de habilitar TEST: token temporal e IAM mínimo comprobados, claves TEST y webhook configurados mediante intervención segura, expedientes/identidades ficticios y pruebas con tarjetas oficiales de Stripe. No hay usuarios reales migrados. Las reglas deny-all preservan las colecciones privadas, pero las lecturas operativas desde SDK de las aplicaciones aún requieren un diseño y pruebas específicos; no abrir un catch-all para resolverlo.

Antes de producción: cierre de sesiones heredadas, remediación aprobada de la auditoría operativa, integración funcional completa Cliente/Conductor/Despachador, pruebas Android/3DS, conciliación de reembolsos/disputas y costos Connect/IVA según cuenta, identidad de servidor definitiva, infraestructura comercial y aprobación explícita de Stripe LIVE. Este paquete no habilita ese corte.

## Paquete y rollback

```sh
python deploy/neubox/package-qa.py /ruta/privada/TRIPLOGIX_NEUBOX_QA.zip
```

Subir a una carpeta privada y extraer en `/home/portalic`; el único prefijo del ZIP es `triplogix-qa-api/`. Antes de reemplazar una versión QA, comprimir su carpeta a un respaldo privado y verificar el archivo. No extraer en `public_html` ni en `triplogix.org`.

Rollback: bloquear `paymentsEnabled` y `migrationEnabled` en configuración privada; conservar registros de operaciones y conciliación; restaurar el respaldo de código QA. Nunca borrar el historial de idempotencia, vínculos ni documentos financieros como parte de un rollback. No revertir un pago mediante cambios locales de estado.

## Fuentes técnicas

- [Separate Charges and Transfers, regiones y responsabilidad](https://docs.stripe.com/connect/separate-charges-and-transfers?platform=web&integration=custom&ui=elements&api-integration=paymentintents)
- [Verificación de ID tokens Firebase](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
- [Consulta de cuenta Identity Platform](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v1/projects.accounts/lookup)
- [Firmas y entregas de webhook](https://docs.stripe.com/events/manage-webhook-endpoints)
- [Protección de claves de cuentas de servicio](https://docs.cloud.google.com/iam/docs/best-practices-for-managing-service-account-keys)
