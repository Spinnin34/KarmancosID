# @karmancosid/web

SDK browser para clientes OIDC públicos. Requiere HTTPS salvo localhost, registrar la URI de retorno exacta y aprobar el origen web en la consola de Karmancos ID.

## Instalación

```sh
npm install @karmancosid/web
```

Sin gestor de paquetes, importa `https://id.karmancos.space/sdk/v1.js`.

## Botón de inicio de sesión

```js
import { createKarmancosID } from "@karmancosid/web";

const karmancos = createKarmancosID({
  issuer: "https://id.karmancos.space",
  clientId: "kmc_...",
  redirectUri: "https://mi-sitio.com/auth/callback",
  scopes: ["profile", "email"],
  storage: "local",
});

const session = await karmancos.restore(); // null si hay que entrar

karmancos.renderButton(document.getElementById("entrar"), {
  onSuccess: (session) => console.log(session.user.name),
  onError: (error) => console.error(error.code),
});
```

Con tu propio botón, llama a `karmancos.signIn()` directamente en el clic: el navegador solo permite abrir la ventana en ese momento. Si la bloquea, el inicio sigue en la página completa.

## Página de retorno

```js
import { completePopup } from "@karmancosid/web";

if (!completePopup()) {
  // Se usó la página completa.
  const session = await karmancos.completeRedirect();
}
```

## Conservar la sesión

Con `storage: "local"` la sesión sobrevive a recargas y se comparte entre pestañas; con `"session"` dura lo que la pestaña. Por defecto es `"memory"` y se pierde al recargar.

| Método | Uso |
| --- | --- |
| `restore()` | Recupera la sesión al cargar la página, o devuelve `null`. |
| `getAccessToken(session)` | Token válido para llamar a tu API. |
| `onSessionChange(listener)` | Avisa al entrar, renovar y salir, también desde otra pestaña. |
| `signOut(session, { everywhere, returnTo })` | Sale de la aplicación y, con `everywhere`, de Karmancos ID en ese dispositivo. |

Los tokens se renuevan solos. Un fallo de conexión da el error `network` y no cierra la sesión; `session_expired` sí significa que hay que volver a entrar. Lo guardado en `"local"` está al alcance de cualquier script de tu página: evita HTML sin escapar y define una política CSP.

## Opciones de `signIn`

| Opción | Uso |
| --- | --- |
| `mode` | `"popup"` (por defecto) o `"redirect"`. |
| `prompt` | `"select_account"` deja elegir cuenta, `"login"` pide identificarse otra vez, `"consent"` repite los permisos. |
| `loginHint` | Usuario o correo que aparece escrito. |
| `maxAge` | Segundos máximos desde la última identificación. |
| `timeoutMs` | Espera máxima de la ventana; cinco minutos por defecto. |

Los errores son `KarmancosIDError` con `code`: `popup_closed`, `access_denied`, `timeout`, `network`, `invalid_response`, `invalid_configuration`, `insecure_context`, entre otros.

Si tu página envía `Cross-Origin-Opener-Policy: same-origin` sin aislamiento completo, la ventana parecerá cerrada nada más abrirse. Usa `same-origin-allow-popups`. Con aislamiento completo (`Cross-Origin-Embedder-Policy`) funciona sin cambios.

## Datos en la cuenta

Con el permiso `data`:

```js
await karmancos.data.set(session, "preferencias", { tema: "oscuro" }, { label: "Preferencias" });
await karmancos.data.get(session, "preferencias");
await karmancos.data.list(session);
await karmancos.data.remove(session, "preferencias");
```

Añade `shared: true` para que otras aplicaciones con el permiso `data.shared` puedan leerlo con `karmancos.data.shared(session, { key })`. La persona puede dejar de compartirlo.

## Qué conviene saber

- Comprueba `session.scopes`: la persona puede rechazar permisos.
- No se usan secretos de cliente. `session.expiresAt` indica cuándo caduca ese token, no la sesión.
- El correo llega como dato de perfil. Trata `email_verified` como `false` salvo que sea `true` de forma explícita.

## Publicación

El SDK se ofrece bajo MIT. Una persona con permiso en el scope `@karmancosid` puede publicarlo con `npm publish` desde este directorio. Tras cambiarlo, ejecuta `bun run sdk:sync` en `web/` para actualizar la copia que sirve Karmancos ID.
