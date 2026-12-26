# Arquitectura de Karmancos ID

## Vista general

```mermaid
flowchart LR
    Browser[Usuario y navegador] -->|HTTPS| Vercel[Vercel]
    Vercel --> Astro[Astro + Vue]
    Astro -->|funciones Node: cuentas, admin, OAuth/OIDC| Mongo[(MongoDB externo)]
    Client[Aplicación integrada] -->|Authorization Code + PKCE S256| Vercel
```

Vercel aloja la aplicación y ejecuta sus rutas API. MongoDB es un servicio externo de datos. No hay runtime Java, contenedor, servidor local de producción, SMTP ni otro servicio auxiliar en el despliegue.

## Estructura del proyecto

- `web/src/pages/`: rutas de Astro y puntos de entrada HTTP.
- `web/src/components/`: formularios y paneles Vue, con componentes UI y vistas reutilizables.
- `web/src/lib/identity-api.ts`: cliente compartido del navegador, gestión CSRF y errores de API.
- `web/src/server/identity/`: funciones de API agrupadas por autenticación, cuentas, administración, recuperación, MFA y OAuth/OIDC.
- `web/src/server/identity/storage.ts`: conexión MongoDB reutilizada por instancia cálida, colecciones y límites de pool.
- `web/src/server/identity/*-repository.ts`: consultas de usuarios, clientes y consentimientos separadas de las rutas.
- `web/src/server/identity/operations.ts`: auditoría y límites de peticiones.
- `web/src/server/identity/types.ts`: contratos de persistencia y protocolo.
- `web/scripts/create-indexes.mjs`: inicialización repetible de índices, ejecutada como tarea operativa.
- `sdk/`: SDK de navegador. Las rutas OIDC y exportaciones del SDK forman contratos públicos estables.

## Identidad, MFA y recuperación

El registro crea cuentas con `emailVerified: false`. No existe una ruta de envío o comprobación de correo. La cuenta usa contraseña local para entrar a Karmancos ID; OAuth/OIDC permite que otras aplicaciones deleguen acceso.

Las cuentas administradoras deben configurar TOTP antes de entrar al panel. Los secretos TOTP se cifran con AES-256-GCM y la clave `KARMANCOS_MFA_ENCRYPTION_KEY_B64`. Se generan códigos de recuperación de un uso y solo se muestran al activar MFA. Los accesos, consumos de recuperación, cambios de perfil y acciones administrativas relevantes quedan en auditoría.

Las sesiones autenticadas no caducan por inactividad. Los refresh tokens de clientes confidenciales se rotan al usarse y tampoco caducan por tiempo. Ambos se revocan al cerrar sesión o retirar el acceso. La cookie persistente se renueva al usar Karmancos ID. El servidor actualiza el último acceso en MongoDB como máximo cada cinco minutos para reducir escrituras repetidas. Las sesiones anónimas y los pasos de configuración/verificación MFA pendientes caducan a los 30 minutos. La persona puede revocar sesiones desde su cuenta.

El cierre iniciado desde un cliente pide confirmación y protege el envío con CSRF. Al cerrar sesión, Karmancos ID revoca sus tokens OIDC y envía un Logout Token firmado a los clientes que registraron `backchannel_logout_uri`. Cada aplicación conectada debe validar ese token y cerrar su sesión local por `sub`; las aplicaciones sin ese endpoint no pueden recibir el cierre remoto. Los cambios sensibles de contraseña, perfil o acceso revocan sesiones y autorizaciones y notifican a esos clientes. Discovery anuncia Back-Channel Logout sin soporte de `sid`.

Si una persona pierde acceso, la administración verifica su identidad fuera del producto, inicia sesión con TOTP y le entrega un código de recuperación de un solo uso, limitado a 30 minutos. Karmancos ID solo guarda el hash del código; la administración nunca puede consultar contraseñas. También puede poner una nueva directamente (`POST /api/admin/users/:id/password`): no se aplican los requisitos del registro, se conservan la verificación en dos pasos y las llaves de acceso, y se anulan los códigos de recuperación pendientes. El restablecimiento revoca sesiones y autorizaciones anteriores.

## Llaves de acceso y sesiones

Las llaves de acceso (WebAuthn) quedan ligadas al dominio del emisor y exigen verificación de la persona, por lo que cuentan como dos factores. El reto se guarda en la sesión, se consume una vez y caduca a los cinco minutos. La cookie de sesión solo existe en el navegador: MongoDB guarda su hash. Los cambios delicados (llaves, dos pasos, correo, usuario, copia de datos y borrado) piden volver a identificarse si han pasado más de 15 minutos; la API responde `403` con el código `reauthentication_required`.

## Ventana de inicio de sesión

El SDK abre `/oauth2/authorize?display=popup` en una ventana de 460 px. Las páginas de acceso y permiso usan el mismo diseño como página completa o como ventana. La respuesta vuelve a la URL de retorno de la aplicación, que la entrega por `BroadcastChannel` y `postMessage` dentro de su propio origen. Por eso `Cross-Origin-Opener-Policy` solo se aplica a `/cuenta` y `/admin`.

`prompt` admite `none`, `login`, `consent` y `select_account`; también se respetan `max_age` y `login_hint`. Las respuestas incluyen `iss` (RFC 9207).

## Datos en la cuenta

Con el permiso `data`, una aplicación guarda valores JSON en la cuenta (`/api/v1/data`), hasta 64 KB por valor, 200 valores y 1 MB por aplicación y persona. Se cifran con AES-256-GCM. Un valor es privado salvo que la aplicación lo marque como `shared`; solo entonces pueden leerlo otras que tengan `data.shared` (`/api/v1/shared`). La persona ve cada dato en su cuenta y puede dejar de compartirlo o borrarlo.

## OAuth 2.0 / OpenID Connect

El proveedor expone Authorization Code, PKCE S256, callbacks exactos, `state`, `nonce`, scopes y subjects pairwise. Los clientes públicos no usan secreto ni reciben refresh token. Los clientes confidenciales deben proteger el secreto en su servidor. El SDK comprueba firma y claims del ID token antes de devolver la identidad.

Con el scope `profile`, los tokens OIDC y UserInfo incluyen `role: "ADMIN"` para cuentas administradoras; las demás cuentas no reciben ese claim. Karmancos ID exige MFA a las cuentas administradoras antes de autorizar el cliente. Los cambios de rol revocan el acceso OIDC y notifican a los clientes que registraron el cierre de sesión back-channel.

Los identificadores `sub` no contienen el correo y dependen del HMAC estable. Mantén el issuer, las claves de firma y el HMAC al migrar; cualquier rotación debe planear la continuidad de identidades y tokens.

Cada cliente declara qué permisos puede pedir. Editar sus direcciones no cambia los `sub`: el sector queda fijado al crearlo.

## Operación

Las funciones reutilizan un pool MongoDB acotado. Alinea la región de Vercel y MongoDB, mide latencia y conexiones desde staging, y confirma copias restaurables, alertas, límites, rotación y reversión antes de publicar. Consulta [despliegue](DEPLOYMENT.md).
