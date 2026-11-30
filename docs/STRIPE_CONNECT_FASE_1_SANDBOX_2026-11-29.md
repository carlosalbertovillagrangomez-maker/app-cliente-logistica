# Actualización WIF (29/11/2026)

El backend compartido Cliente Preview usa identidad temporal Vercel OIDC → Google STS → IAM Credentials → Firestore. No se genera ni configura una clave privada JSON. La cuenta y proveedor están fijados exclusivamente a triplogix-auth-staging, proyecto 932126690715, pool triplogix-vercel-staging, proveedor vercel-cliente-preview, cuenta triplogix-staging-backend. Conductor consume el backend Cliente; no necesita duplicar credenciales ni endpoints. Requiere OIDC habilitado en Vercel, IAM Credentials y STS habilitados, permiso de suplantación y acceso mínimo Firestore. No activar pagos hasta verificar reglas, datos ficticios y pruebas E2E. Producción y claves Stripe live siguen bloqueadas. La prueba de unidad usa respuestas simuladas; no sustituye una comprobación real.

# TRIPLOGIX / Stripe Connect — Fase I (únicamente sandbox)
Última actualización: 29 de noviembre de 2026
**Versión de política: connect-mx-mauricio-10-after-fees-v2.**
Esta versión sustituye completamente la política anterior de tarifas infladas y cargos por destino.

## Regla de negocio APROBADA por el usuario
- El CLIENTE ve y acepta una tarifa FINAL total única (no se agrega nada al autorizar/capturar).
- MAURICIO / TRIPLOGIX conserva exactamente el **10% de ese TOTAL capturado**, antes de ajustes por devoluciones o impuestos propios del negocio.
- STRIPE cobra sus comisiones de procesamiento y el impuesto aplicable.
- CONDUCTOR recibe el **90% restante MENOS las comisiones reales de Stripe**, mediante Stripe Connect.
- Ejemplo ilustrativo con cargo de $100 MXN, comisión de plataforma $10, procesamiento $7.10 e impuesto $1.14: al conductor $81.76; la plataforma retiene $10.00.
- La tarifa de $100 del ejemplo ya es el precio final. NO sumar $8.24 al cliente ni etiquetar $81.76 como depósito bancario.
- Otros cargos de Connect, ajustes, reembolsos, impuestos del transportista y disputas requieren conciliación propia y acuerdos legales; pueden afectar el resultado contable. La comisión de transacción en \`balance_transaction.fee\` debe incluir los cargos pertinentes; verificarlo frente a Stripe en TEST antes de operar.

## Implementación técnica corregida
- Modelo: **separate charges and transfers** (cobro a la plataforma, transferencia posterior).
- **No utilizar** \`application_fee_amount\` ni \`transfer_data.destination\` en el PaymentIntent inicial, ya que enviaría el 90% al conductor antes de conocer la comisión real y la plataforma pagaría la comisión de Stripe.
- \`POST /api/stripe/approve-quote\`: despacho valida un precio total y crea orden privada.
- \`POST /api/stripe/accept-quote\`: el cliente acepta la cantidad final exacta.
- \`POST /api/stripe/authorize\`: crea PaymentIntent \`capture_method=manual\`, sin transferencias automáticas. Requiere identidad Firebase y cuenta Connect verificada.
- \`POST /api/stripe/approve-final\`: despacho aprueba el total definitivo igual o menor al autorizado.
- \`POST /api/stripe/capture\`: captura únicamente el total aprobado; sin transferencia al conductor.
- \`POST /api/stripe/webhook\`: confirma captura firmada y registra \`captured_pending_settlement\`.
- \`POST /api/stripe/settle\`: administración financiera revisa, valida PaymentIntent \`succeeded\`, obtiene el cargo expandido y su \`balance_transaction.fee\` **real**, calcula \`total - 10% - fee\`, y crea transferencia \`tr_*\` con \`source_transaction\` e idempotency key, asociada al conductor y viaje.
- \`GET /api/stripe/driver-status\`: consulta estado de cuenta Connect.
- \`POST /api/stripe/cancel\`: cancela una autorización antes de capturar. Cargo capturado requiere otro flujo de reembolso / reversión y conciliación.
- \`POST /api/setup-intent\`: alta segura de método de pago de test, no permite sesión local.
- \`POST /api/stripe/quote-preview\`: ilustración; nunca autoriza dinero.

## Invariantes de seguridad
- **Producción desactivada** mediante \`requireSandbox()\`: sólo Vercel Preview con \`STRIPE_CONNECT_SANDBOX_ENABLED=true\` y \`sk_test_...\`. \`sk_live_...\` se rechaza.
- La app Cliente usa actualmente sesión local y credenciales históricas en Firestore: **NO** hay autorización financiera válida hasta migrar Firebase Authentication.
- Todas las APIs monetarias exigen FirebaseAuth JWT firmado y vinculación del UID en \`stripeIdentityBindings/{uid}\` con \`status=verified\`, más cuenta asociada a \`clientId\` o \`driverId\`.
- La tarifa autorizada y el evento Stripe se guardan exclusivamente en colecciones **privadas** (stripeOrders, stripeWebhookEvents, stripeCustomers, stripeConnectDrivers, stripeIdentityBindings); bloquear lectura/escritura directa de apps Firebase SDK mediante reglas adecuadas.
- La ruta debe tener \`clientId\` auténtico verificado por backend. Hoy se crea desde cliente vía Firestore SDK: requiere reglas, escritura por servidor o validación de propietario antes del piloto.
- Todas las cifras son centavos enteros MXN. Nunca permitir un pago mayor que la autorización, ni transferencia antes del webhook.
- Usar \`idempotencyKey\` de Stripe para evitar cobros y transferencias dobles; verificar concurrencia y reinicios de proceso.
- Confirmar antes del piloto que **Stripe Connect soporta cargos separados y transferencias** para la cuenta/país México y que los gastos/impuestos pertinentes aparezcan en la fuente de conciliación utilizada.
- Los \`fee\` extras (Connect, payout, movimientos separables) que NO estén incluidos en balance_transaction requieren conciliación adicional y una decisión contractual sobre su deducción del conductor; no inventar que ya se descontaron.

## Variables SÓLO en Vercel Preview del proyecto Cliente
\`STRIPE_CONNECT_SANDBOX_ENABLED=true\`, \`STRIPE_SECRET_KEY=sk_test_...\`,
\`STRIPE_TEST_WEBHOOK_SECRET=whsec_...\`, \`FIREBASE_PROJECT_ID=...\`,
\`IDENTIDAD_TEMPORAL_WIF (sin variable JSON)=...\`, \`STRIPE_TEST_ALLOWED_ORIGINS=...\`,
\`STRIPE_TEST_DRIVER_RETURN_URL=https://...\`,
\`STRIPE_TEST_DRIVER_REFRESH_URL=https://...\`,
\`STRIPE_TEST_PROCESSING_RATE_BPS=360\`,
\`STRIPE_TEST_PROCESSING_FIXED_CENTS=300\`,
\`STRIPE_TEST_PROCESSING_TAX_BPS=1600\`,
\`STRIPE_TEST_CONNECT_FEE_CENTS=0\`.
Las últimas cuatro variables se usan únicamente para **previsualizar** un estimado, NUNCA para repartir dinero realmente capturado.

**No compartir claves privadas en chat, repositorio ni WhatsApp.**
En Conductor Preview configurar \`VITE_TRIPLOGIX_STRIPE_SANDBOX=true\` y
\`VITE_STRIPE_TEST_API_BASE=https://URL_DE_PREVIEW_CLIENTE\`.

## Pruebas obligatorias
1. \`node --test tests/stripeConnectQuote.test.js\`: 10% Mauricio, fee Stripe al conductor, 100→10+8.24+81.76, no doble recargo, captura parcial, rechazo montos inválidos y bloqueo live.
2. \`npx eslint\` de módulos modificados, \`node --check\` endpoints, \`npm run build\`.
3. Stripe TEST end-to-end: identidad Firebase, tarifa aceptada, PaymentIntent manual, \`requires_capture\`, finalizar viaje, revisar tarifa, capturar, webhook, \`balance_transaction.fee\`, transfer \`tr_*\`, saldo de plataforma y cuenta Conductor.
4. Reintentos y webhooks desordenados; ningún giro duplicado. Probar cancelaciones antes de capturar, cambio de conductor, monto superior al autorizado, fee elevado, tarjetas internacionales y cuenta Connect no validada.
5. Antes de producción: migración de autenticación, reglas de seguridad, conciliación y reversión de transferencias, 3DS, políticas de cancelación, motor tarifario en servidor, revisión fiscal/legal y autorización expresa del propietario.

## Estado real del trabajo
Este código permanece en **rama de prueba / PR borrador**, no fusionado ni desplegado a producción.
El usuario realizó una transacción de TEST en el Dashboard, pero **no hay prueba end-to-end de las aplicaciones TRIPLOGIX** ni transferencia automatizada completada desde esta nueva API.
