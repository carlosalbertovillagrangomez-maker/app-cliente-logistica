# TRIPLOGIX · Stripe Connect | Fase I, sólo sandbox
Fecha: 29 de noviembre de 2026. Rama de trabajo aislada.

## Modelo autorizado
- Comisión de TRIPLOGIX: 10% de TARIFA BASE.
- Parte del conductor: 90% de TARIFA BASE.
- Costos de procesamiento incorporados en una TARIFA FINAL ÚNICA aceptada por el cliente antes de autorizar; no cobrar un recargo extra por tarjeta.
- Stripe destination charge con capture_method=manual, transfer_data.destination del conductor, application_fee_amount = TOTAL_FINAL - (90% BASE).
- Lo que Stripe transfiere al conductor no es automáticamente un depósito bancario; depende de su saldo y calendario.
- La parte de TRIPLOGIX en Stripe cubre primero procesamiento e IVA, dejando 10% de base como beneficio NETO ESTIMADO. Tarjeta internacional, Connect, IVA y tasas contractuales pueden alterar ese neto.
- El cobro final no puede superar el importe autorizado. Si supera, hay que solicitar un nuevo consentimiento/autorización. No incrementar cargos silenciosamente.
- La tarifa básica no puede calcularse ni aprobarse por el conductor de manera financiera; la app actual genera precios operativos, aún no firmados en el servidor.

## Estado: NO ACTIVAR CARGOS REALES
La rama incluye los endpoints de sandbox, calculadora, simulador visual y protecciones.
El backend rechaza Vercel production, claves sk_live_ y el estado sin la bandera STRIPE_CONNECT_SANDBOX_ENABLED=true. El UI de Cliente sólo muestra un SIMULADOR con la bandera VITE_TRIPLOGIX_STRIPE_SANDBOX=true. Ninguna transferencia real se ha probado ni activado.

### Bloqueantes antes del piloto
1. Las apps actuales inician sesión con contraseña en Firestore/localStorage. NO es identidad financiera; migrar a Firebase Authentication y verificar tokens firmados.
2. Crear en una colección PRIVADA stripeIdentityBindings/{firebaseUid} con status=verified, clientId o driverId, registrada y revisada por el administrador. No aceptar UID/IDs sólo desde el teléfono.
3. Hacer inmutables (desde cliente) la creación de rutas, clientId, driverId, tarifas y estado de pago. Hoy las rutas Cliente aún se crean con SDK Firebase en el navegador, por lo que un clientId escrito por el propio usuario NO prueba propiedad. Este branch agrega clientId por compatibilidad, pero NO lo considera autorización.
4. Aislar totalmente las colecciones financieras para que los clientes no puedan leer ni escribirlas mediante Firestore SDK:
   stripeIdentityBindings, stripeConnectDrivers, stripeCustomers, stripeOrders, stripeWebhookEvents.
5. Crear y aprobar orden de pago desde un motor tarifario seguro. Durante el piloto requiere custom claim admin=true y confirmación del precio por despacho; posteriormente pasar a tarifa firmada automáticamente por el servidor.
6. Terminar interfaz real Stripe.js PaymentElement para confirmar un PaymentIntent en el navegador, incluido 3DS. El simulador instalado NO hace confirmCardPayment.
7. Probar reversión de transferencia, reembolso, disputa, fallo de pago, autorización vencida y webhooks duplicados. Verificar políticas fiscales, legales y tarifas de Stripe Connect México.

### Endpoints de prueba en proyecto Cliente
- GET /api/stripe/config: configuración visible y bloqueo.
- POST /api/stripe/quote-preview: estimación didáctica, no crea dinero.
- POST /api/stripe/approve-quote: despacho aprueba base y publica tarifa para aceptación.
- POST /api/stripe/accept-quote: cliente acepta precio exacto.
- POST /api/stripe/authorize: Stripe PaymentIntent test con captura manual; conductor Connect en estado habilitado.
- POST /api/stripe/approve-final: despacho acepta importe final dentro de autorización.
- POST /api/stripe/capture: despacho solicita captura; webhook confirma status.
- POST /api/stripe/cancel: libera autorización de viaje cancelado, no hace reembolsos de cargo ya pagado.
- POST /api/stripe/webhook: firma estricta y cuerpo RAW, idempotencia y consulta estado actual.
- POST /api/setup-intent: sustituto seguro del endpoint previo, requiere identidad verificada.
- POST /api/stripe/connect-onboard: identidad Conductor y cuenta Stripe Express TEST.
- GET /api/stripe/driver-status: estado de Connect; no muestra saldo no conciliado.

### Entornos Vercel Preview, NUNCA Production
Configurar en el proyecto Cliente Preview:
STRIPE_CONNECT_SANDBOX_ENABLED=true
STRIPE_SECRET_KEY=sk_test_... (no pegar aquí ni subir a GitHub)
STRIPE_TEST_WEBHOOK_SECRET=whsec_...
STRIPE_TEST_PROCESSING_RATE_BPS=360 (ilustración, validar con Stripe)
STRIPE_TEST_PROCESSING_FIXED_CENTS=300 (ilustración)
STRIPE_TEST_PROCESSING_TAX_BPS=1600 (ejemplo IVA sobre comisión, verificar)
STRIPE_TEST_CONNECT_FEE_CENTS=0 (ajustar de acuerdo con contrato)
STRIPE_TEST_DRIVER_RETURN_URL=https://... (ruta test HTTPS)
STRIPE_TEST_DRIVER_REFRESH_URL=https://... (ruta test HTTPS)
STRIPE_TEST_ALLOWED_ORIGINS=https://... (sólo orígenes explícitos)
FIREBASE_PROJECT_ID=sistema-transporte-dec9d
FIREBASE_SERVICE_ACCOUNT_JSON=... (secreto servidor, con mínimo permiso)
VITE_TRIPLOGIX_STRIPE_SANDBOX=true (sólo para vista de prueba)

Proyecto Conductor Preview:
VITE_TRIPLOGIX_STRIPE_SANDBOX=true
VITE_STRIPE_TEST_API_BASE=https://URL_PREVIEW_CLIENTE

**Reglas Firestore**: antes de probar, adaptar en la configuración existente las siguientes denegaciones:
match /stripeIdentityBindings/{id} { allow read, write: if false; }
match /stripeConnectDrivers/{id} { allow read, write: if false; }
match /stripeCustomers/{id} { allow read, write: if false; }
match /stripeOrders/{id} { allow read, write: if false; }
match /stripeWebhookEvents/{id} { allow read, write: if false; }
No aplicar sin revisar toda la jerarquía y reglas existentes. El backend usa la cuenta de servicio por IAM, no permisos de cliente.

### Prueba secuencial sugerida
CI de ambas ramas → activar identidad verificada → onboarding Connect TEST → tarifa aprobada → aceptación informada → PaymentIntent TEST manual → autenticación 3DS cuando proceda → requires_capture → viaje Finalizado → aprobación final → captura → webhook firmado → registro de pago y reparto → caso cancelación y vencimiento.
Si no hay Firebase Auth o cuenta de servicio, los endpoints deben devolver 401/403/423/503 y NO ejecutar acciones monetarias.
Stripe autorización típicamente caduca a los pocos días; consultar capture_before antes de ejecutar el viaje. No autorizar al programar una fecha futura si todavía no se ha asignado el conductor.

### Fuera de alcance en esta rama
Activación de dinero real, cambios de Firestore Rules, migración de contraseñas heredadas, conciliación fiscal, interfaz de pagos con tarjeta autenticada, captura automática sin revisión, reembolsos, nuevas APK/AAB y Play Store. Se requieren pruebas reales sólo después de autorización explícita.
