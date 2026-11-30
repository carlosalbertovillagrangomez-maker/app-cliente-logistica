# Firestore del piloto financiero QA

`firestore.staging.rules` es una política de **lectura limitada para el piloto financiero**, preparada para `triplogix-auth-staging`. No se publicó en Google Cloud. No es la política de operación comercial y no debe desplegarse en `sistema-transporte-dec9d`.

Las consultas Cliente usan `clientId` del expediente vinculado por servidor, nunca el nombre de la persona. Dos clientes con el mismo nombre no comparten viajes. Conductor puede consultar viajes con su `driverId` y ofertas con su `ofertaPara`. Se comprueban correo verificado, vínculo vigente, `authUid` y expediente activo o aprobado. El administrador verificado puede consultar rutas.

El SDK no puede leer perfiles completos, vínculos, órdenes, clientes Stripe, eventos, operaciones ni colecciones futuras. Tampoco puede crear, modificar o eliminar rutas o vistas, incluido el administrador. Esas operaciones usan servidor con IAM: esta política no sustituye sus controles. Las funciones comerciales actuales de alta, perfil, chat, asignación y navegación que escriben con SDK **requieren migración a API y pruebas antes del corte comercial**; no se abren para completar una demostración.

Cliente consulta `tripDriverViews/{tripId}` para los datos visibles de su conductor. Crear esa vista únicamente por servidor y con los campos permitidos `name`, `phone`, `vehicle`, `vehicleModel`, `vehicleType`, `vehiclePlate`, `rating`, `fotoPerfil`, `status`; sin documentos personales, información bancaria, tokens ni ubicación global del conductor. La propiedad se obtiene de `rutas/{tripId}.clientId`, no de un campo editable de la vista.

## Verificación local

Requiere Node 24 y Java 21. No necesita una cuenta Google ni Stripe:

```sh
npm ci
npx --yes firebase-tools@15.37.0 emulators:exec --project demo-triplogix-security --config firebase.staging.json --only firestore "node --test security/firestore.staging.test.mjs"
```

Los 19 escenarios verifican consultas positivas, homónimos, aislamiento entre clientes y conductores, correo no verificado, perfiles suspendidos o incompatibles, vínculo revocado, claims falsificados y rechazo de lecturas/escrituras privadas. Las pruebas rechazan un host remoto y fijan un proyecto `demo-`; solo crean fixtures locales ficticios. CI ejecuta la misma batería sin credenciales.

Antes de publicar en Staging, configurar por un canal seguro la identidad de servidor y sus permisos mínimos, preparar únicamente expedientes ficticios, revisar esta política y los consumidores de SDK y conservar las reglas anteriores. No se incluye un comando de despliegue por defecto. La autorización anterior de lectura del proyecto operativo no autoriza cambiar sus reglas.

Fuentes: [reglas y consultas](https://firebase.google.com/docs/firestore/security/rules-query), [pruebas con Emulator](https://firebase.google.com/docs/rules/unit-tests).
