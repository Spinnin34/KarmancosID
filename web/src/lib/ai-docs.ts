/**
 * The integration guide for AI models, published at /llms.txt (short) and /llms-full.txt (complete).
 * It is written for a reader that will turn it straight into code: rules first, complete examples, nothing implied.
 * The tests compare it with the real scopes, endpoints and SDK, so it cannot fall behind them unnoticed.
 */
const rules = `1. No inventes credenciales. \`client_id\` empieza por \`kmc_\` y lo entrega Karmancos ID cuando una persona registra la aplicación. Si no lo tienes, pídelo y deja una variable de entorno.
2. Elige el tipo correcto: con servidor propio, cliente **confidencial** (con secreto). Solo navegador o móvil, cliente **público** (sin secreto). Nunca pongas el secreto en código que llegue al navegador.
3. PKCE \`S256\` y \`state\` son obligatorios para todos los clientes, también con secreto. \`redirect_uri\` debe coincidir carácter a carácter con una dirección registrada.
4. **Que caduque un token no es cerrar sesión.** El token de acceso y el ID token duran una hora; la sesión de tu aplicación debe durar lo que tú decidas. No uses \`exp\` ni \`expires_in\` como duración de la sesión.
5. Cierra la sesión solo si el token endpoint responde \`invalid_grant\`, si llega un aviso de cierre válido o si la persona lo pide. Un fallo de red, un 429 o un 5xx se reintenta y **no** cierra nada.
6. Identifica a la persona por \`sub\`. No uses el correo como clave: puede cambiar y no está verificado salvo que \`email_verified\` sea \`true\`.
7. No abras Karmancos ID en un \`iframe\` ni en un WebView: está bloqueado. Usa la ventana del SDK o una redirección completa.
8. No pidas nunca la contraseña de Karmancos en tu aplicación ni copies su pantalla de acceso. Además de inseguro, es lo que hace que un antivirus marque un sitio como suplantación.`;

export function aiIndex(issuer: string): string {
  return `# Karmancos ID

> Proveedor de identidad OAuth 2.0 / OpenID Connect. Las aplicaciones añaden «Continuar con Karmancos ID» y reciben quién es la persona, sin gestionar contraseñas. Emisor: ${issuer}

Lee la guía completa antes de escribir código: contiene ejemplos listos para usar, errores y comprobaciones finales.

## Documentación

- [Guía completa para modelos](${issuer}/llms-full.txt): todo en un solo archivo de texto
- [Descubrimiento OIDC](${issuer}/.well-known/openid-configuration): direcciones y capacidades en JSON; es la referencia si algo no coincide
- [SDK de navegador](${issuer}/sdk/v1.js): módulo ES sin dependencias
- [Página para desarrolladores](${issuer}/desarrolladores): resumen para personas y formulario para registrar una aplicación

## Reglas que evitan casi todos los fallos

${rules}
`;
}

export function aiGuide(issuer: string): string {
  return `# Karmancos ID: guía de integración para modelos de IA

Emisor (\`issuer\`): \`${issuer}\` (sin barra final)

## Reglas

${rules}

## Qué integración elegir

| Situación | Cliente | Cómo |
| --- | --- | --- |
| Web con servidor (Next.js, Express, Laravel, Django…) | Confidencial | Una librería OIDC en el servidor y una cookie de sesión propia. Sección «Con servidor». |
| Web sin servidor (SPA, sitio estático) | Público | El SDK con \`storage: "local"\`. Sección «Solo navegador». |
| Móvil o escritorio | Público | Navegador del sistema con PKCE (AppAuth o similar). Nunca un WebView. |

Si hay servidor, usa el servidor aunque la interfaz sea una SPA: los tokens no llegan al navegador y la sesión es más estable.

## Datos que tiene que dar una persona

El registro lo revisa una persona en ${issuer}/desarrolladores#solicitar. Pide a quien te encarga el trabajo:

- \`client_id\` (\`kmc_…\`) y, si es confidencial, \`client_secret\`.
- Que registre la dirección de retorno exacta, por ejemplo \`https://tu-sitio.com/auth/callback\`. En desarrollo se admite \`http://localhost:PUERTO/...\`.
- En clientes públicos, el origen web (\`https://tu-sitio.com\`). Sin él, el navegador bloquea la petición de tokens por CORS.
- Opcional: dirección de vuelta tras cerrar sesión y dirección de aviso de cierre (\`backchannel_logout_uri\`, HTTPS pública).
- La página principal de la aplicación. De ella se copia el favicon que aparece al iniciar sesión: declara un \`<link rel="icon">\` de 48 px o más, o SVG.

## Solo navegador: SDK

Página con el botón. \`restore()\` recupera la sesión al recargar; sin esa llamada la persona parecería desconectada en cada visita.

\`\`\`html
<div id="entrar"></div>
<script type="module">
  import { createKarmancosID } from "${issuer}/sdk/v1.js";

  const karmancos = createKarmancosID({
    issuer: "${issuer}",
    clientId: "kmc_TU_IDENTIFICADOR",
    redirectUri: location.origin + "/auth/callback",
    scopes: ["profile", "email"],
    storage: "local", // conserva la sesión al recargar y entre pestañas
  });

  function mostrar(session) {
    // session es null cuando la persona no ha entrado
    document.getElementById("entrar").hidden = Boolean(session);
  }

  karmancos.renderButton(document.getElementById("entrar"), {
    onError: (error) => { if (error.code !== "popup_closed") console.error(error.code, error.message); },
  });
  karmancos.onSessionChange(mostrar); // entrar, renovar y salir, también desde otra pestaña
  mostrar(await karmancos.restore());
</script>
\`\`\`

Página de retorno, en la dirección registrada (\`/auth/callback\`):

\`\`\`html
<script type="module">
  import { completePopup, createKarmancosID } from "${issuer}/sdk/v1.js";

  if (!completePopup()) {
    // La ventana estaba bloqueada y se usó la página completa.
    const karmancos = createKarmancosID({ /* exactamente las mismas opciones */ });
    await karmancos.completeRedirect();
    location.replace("/");
  }
</script>
\`\`\`

### Métodos

| Método | Uso |
| --- | --- |
| \`signIn(options)\` | Abre la ventana. Llámalo directamente en el clic, sin \`await\` antes. Opciones: \`mode\`, \`prompt\`, \`loginHint\`, \`maxAge\`, \`timeoutMs\`. |
| \`renderButton(element, options)\` | Botón listo. Acepta además \`text\`, \`theme\`, \`onSuccess\` y \`onError\`. |
| \`completeRedirect()\` | Termina un inicio hecho en página completa. |
| \`restore()\` | Sesión guardada, renovada si hace falta, o \`null\`. Llámalo al cargar la página. |
| \`refresh(session)\` | Sesión con un token válido. Rara vez hace falta: los demás métodos ya renuevan. |
| \`getAccessToken(session)\` | Token válido para llamar a tu API. Pídelo antes de cada llamada; no lo guardes. |
| \`onSessionChange(listener)\` | Avisa con la sesión o con \`null\`. Devuelve una función para dejar de escuchar. |
| \`userInfo(session)\` | Datos actuales de la persona. |
| \`signOut(session, { everywhere, returnTo })\` | Sale de esta aplicación. \`everywhere: true\` lleva además a cerrar la sesión de Karmancos ID en este dispositivo. |
| \`revoke(session)\` | Retira los tokens y olvida la sesión, pero avisa si falla la conexión. |
| \`data.get / set / list / remove / shared\` | Datos en la cuenta; ver más abajo. |

\`storage\`: \`"memory"\` (por defecto, se pierde al recargar), \`"session"\` (dura lo que la pestaña) o \`"local"\` (permanece). Con \`"local"\`, un script malicioso en tu página podría leer los tokens: evita HTML sin escapar y define una política CSP.

### Cabeceras de tu sitio

- CSP: \`script-src ${issuer}; connect-src ${issuer}; img-src ${issuer}\`, además de lo tuyo.
- \`Cross-Origin-Opener-Policy: same-origin-allow-popups\`. Con \`same-origin\` la ventana parece cerrada al instante (\`popup_closed\`).

## Con servidor

Usa una librería OIDC mantenida y el descubrimiento automático. No escribas el protocolo a mano. Con Auth.js (Next.js, SvelteKit, Express):

\`\`\`ts
import NextAuth from "next-auth";

export const { handlers, auth, signIn, signOut } = NextAuth({
  // La duración de la sesión es tuya, no la del token.
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  providers: [{
    id: "karmancos",
    name: "Karmancos ID",
    type: "oidc",
    issuer: "${issuer}",
    clientId: process.env.KARMANCOS_CLIENT_ID,
    clientSecret: process.env.KARMANCOS_CLIENT_SECRET,
    checks: ["pkce", "state", "nonce"], // PKCE es obligatorio y no siempre viene activado
    authorization: { params: { scope: "openid profile email" } },
  }],
});
// Dirección de retorno que hay que registrar: https://tu-sitio.com/api/auth/callback/karmancos
\`\`\`

Con cualquier otra librería configura: descubrimiento desde el emisor, \`response_type=code\`, PKCE \`S256\`, \`state\`, \`nonce\`, y secreto por \`client_secret_basic\` o \`client_secret_post\`. Tras validar el ID token, crea **tu propia** sesión (cookie \`HttpOnly\`, \`Secure\`, \`SameSite=Lax\`) y guarda \`sub\` y \`sid\` en ella.

### Renovar tokens

Solo hace falta si llamas a \`/userinfo\` o a la API de datos después de la primera hora. Si solo identificas a la persona al entrar, no necesitas renovar nada.

\`\`\`http
POST /oauth2/token
Authorization: Basic base64(client_id:client_secret)
Content-Type: application/x-www-form-urlencoded

grant_type=refresh_token&refresh_token=...
\`\`\`

- Cada renovación devuelve un \`refresh_token\` nuevo. Guárdalo en la misma operación en que sustituyes el anterior.
- El anterior se admite 60 segundos más, para reintentos y peticiones simultáneas. Usarlo después se trata como un robo y cierra esa sesión: renueva de una en una (bloqueo por sesión) y no guardes copias.
- Duración: sin límite en clientes confidenciales; 90 días desde la última renovación en los públicos.
- Siempre se entrega, sin pedir \`offline_access\` (si tu librería lo pide, se acepta).

\`\`\`ts
const response = await fetch("${issuer}/oauth2/token", { method: "POST", headers, body });
const tokens = await response.json().catch(() => ({}));
if (response.ok) await guardarTokens(session.id, tokens);
else if (tokens.error === "invalid_grant") await cerrarSesion(session.id); // único caso que cierra
else throw new Error("Fallo temporal: se conserva la sesión y se reintenta");
\`\`\`

### Avisos de cierre de sesión

Si registras \`backchannel_logout_uri\`, Karmancos ID envía un \`POST\` con \`logout_token\` (formulario) cuando la persona cierra sesión:

- Con \`sid\`: cierra **solo** la sesión de tu aplicación que tenga ese \`sid\`. Cerrar todas las de ese \`sub\` echaría a la persona de sus otros dispositivos.
- Sin \`sid\`: cierra todas las sesiones de ese \`sub\` (cambio de contraseña, cuenta bloqueada o permiso retirado).

\`\`\`ts
import { createRemoteJWKSet, jwtVerify } from "jose";
const keys = createRemoteJWKSet(new URL("${issuer}/oauth2/jwks"));

export async function POST(request: Request) {
  try {
    const token = String((await request.formData()).get("logout_token"));
    const { payload } = await jwtVerify(token, keys, {
      issuer: "${issuer}", audience: process.env.KARMANCOS_CLIENT_ID, typ: "logout+jwt", algorithms: ["RS256"],
    });
    const events = payload.events as Record<string, unknown> | undefined;
    if (!events?.["http://schemas.openid.net/event/backchannel-logout"] || "nonce" in payload || !payload.sub) throw new Error("invalid");
    if (payload.sid) await borrarSesiones({ sub: payload.sub, sid: String(payload.sid) });
    else await borrarSesiones({ sub: payload.sub });
    return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch { return new Response(null, { status: 400 }); }
}
\`\`\`

Esta ruta la llama un servidor: exclúyela de la protección CSRF y del middleware de sesión, y responde en menos de 3 segundos.

### Cerrar sesión desde tu aplicación

Borra tu cookie. Eso basta para salir de tu aplicación. Si quieres cerrar también Karmancos ID en ese dispositivo, redirige a \`${issuer}/connect/logout?client_id=…&id_token_hint=…&post_logout_redirect_uri=…&state=…\`; la persona lo confirma y vuelve. No lo hagas por defecto: saldría de todas las aplicaciones que usa ahí.

## Direcciones

| Uso | Dirección |
| --- | --- |
| Descubrimiento | \`GET ${issuer}/.well-known/openid-configuration\` |
| Autorización | \`GET ${issuer}/oauth2/authorize\` |
| Tokens | \`POST ${issuer}/oauth2/token\` |
| Persona | \`GET ${issuer}/userinfo\` |
| Claves públicas | \`GET ${issuer}/oauth2/jwks\` |
| Revocar | \`POST ${issuer}/oauth2/revoke\` |
| Introspección | \`POST ${issuer}/oauth2/introspect\` |
| Cerrar sesión | \`GET ${issuer}/connect/logout\` |
| Datos | \`${issuer}/api/v1/data\` y \`${issuer}/api/v1/shared\` |

Parámetros de autorización: \`client_id\`, \`redirect_uri\`, \`response_type=code\`, \`scope\` (con \`openid\`), \`state\`, \`code_challenge\`, \`code_challenge_method=S256\` y, si quieres, \`nonce\`, \`prompt\` (\`none\`, \`login\`, \`consent\`, \`select_account\`), \`max_age\`, \`login_hint\` y \`display=popup\`. El código dura 5 minutos y sirve una vez.

\`prompt=none\` solo funciona en una redirección completa, no en un \`iframe\` oculto. Para mantener la sesión usa el refresh token, no la renovación silenciosa.

## Permisos

La persona puede aceptar unos y rechazar otros: comprueba el \`scope\` devuelto y no des por hecho ningún campo opcional. La aplicación solo puede pedir los que tenga activados; pedir otro devuelve \`invalid_scope\`.

| Permiso | Qué da |
| --- | --- |
| \`openid\` | \`sub\`, \`sid\`, \`auth_time\`, \`amr\`. Obligatorio. |
| \`profile\` | \`name\`, \`preferred_username\`, \`given_name\`, \`family_name\`, \`picture\` y \`role: "ADMIN"\` en cuentas administradoras. |
| \`email\` | \`email\`, \`email_verified\`. |
| \`phone\` | \`phone_number\`, \`phone_number_verified\` (siempre \`false\`). Solo en \`/userinfo\`. |
| \`address\` | \`address\`. Solo en \`/userinfo\`. |
| \`birthdate\` | \`birthdate\`. Solo en \`/userinfo\`. |
| \`about\` | \`website\`, \`bio\`, \`locale\`. Solo en \`/userinfo\`. |
| \`data\` | Guardar y leer los datos de tu aplicación en la cuenta. |
| \`data.shared\` | Leer datos que otras aplicaciones comparten. |

\`sub\` es distinto para cada aplicación: no sirve para cruzar personas entre servicios. \`role: "ADMIN"\` significa administración de Karmancos ID; no lo conviertas en administración de tu aplicación sin que te lo pidan.

## Datos en la cuenta

\`Authorization: Bearer <access_token>\`. Hasta 200 datos y 1 MB por aplicación y persona, 64 KB por valor y 300 peticiones por minuto. Clave: letras, números y \`. _ : -\`, hasta 128 caracteres.

\`\`\`http
PUT /api/v1/data/preferencias
Content-Type: application/json

{ "value": { "tema": "oscuro" }, "label": "Preferencias", "visibility": "private", "if_version": 3 }
\`\`\`

\`GET /api/v1/data\` lista, \`GET\` y \`DELETE /api/v1/data/{clave}\` leen y borran, \`GET /api/v1/shared?client_id=…&key=…\` lee lo compartido. \`if_version\` es opcional y evita pisar cambios (\`409 version_conflict\`). La persona ve estos datos y puede borrarlos: no guardes ahí la única copia de algo crítico ni secretos.

## Errores

| Error | Causa habitual | Qué hacer |
| --- | --- | --- |
| Página «La URL de retorno no está registrada» | \`redirect_uri\` distinta en barra final, puerto, \`www\` o protocolo | Registrar esa dirección exacta |
| \`invalid_request\` | Falta \`state\` o PKCE \`S256\` | Activar ambos en la librería |
| \`invalid_scope\` | Permiso no activado para la aplicación, o falta \`openid\` | Pedir menos o solicitar que lo activen |
| \`invalid_client\` (401) | Secreto incorrecto, o secreto enviado en un cliente público | Revisar tipo de cliente y variables de entorno |
| \`invalid_grant\` al canjear el código | Código usado dos veces o caducado, u otro \`code_verifier\` | No repetir el canje; en React, evitar que \`StrictMode\` ejecute dos veces el retorno |
| \`invalid_grant\` al renovar | Sesión cerrada o token antiguo reutilizado | Pedir que entre de nuevo |
| \`invalid_token\` (401) | Token caducado o retirado | Renovar una vez y repetir |
| \`insufficient_scope\` (403) | La persona no dio ese permiso | Seguir sin esa función o explicar para qué sirve |
| \`rate_limited\` (429) | Demasiadas peticiones | Esperar lo que indique \`Retry-After\` |
| Error de CORS en \`/oauth2/token\` | Origen web sin registrar | Registrar el origen, sin ruta |

Códigos propios del SDK (\`error.code\`): \`popup_closed\`, \`timeout\`, \`network\`, \`session_expired\`, \`invalid_response\`, \`invalid_configuration\`, \`insecure_context\`. Decide por \`code\`; \`message\` está en español y se puede mostrar.

## Si alguien dice que «se cierra la sesión»

1. ¿La sesión de la aplicación caduca con \`expires_in\` o con el \`exp\` del ID token? Dale su propia duración.
2. ¿Se pierde al recargar? Falta \`storage: "local"\` y \`restore()\`, o la cookie no tiene \`Max-Age\`.
3. ¿Se borra ante cualquier error al renovar? Bórrala solo con \`invalid_grant\`.
4. ¿Renuevan varias peticiones a la vez y se guarda un refresh token antiguo? Añade un bloqueo por sesión.
5. ¿El aviso de cierre borra por \`sub\` aunque traiga \`sid\`? Borra por \`sid\`.

## Si un antivirus bloquea el acceso

- Usa siempre \`${issuer}\` en HTTPS y el botón del SDK; no pases por acortadores ni por redirecciones intermedias.
- No abras la ventana al cargar la página: solo tras un clic.
- Si la ventana se bloquea, el SDK continúa en la página completa. Con \`network\`, muestra un botón para reintentar.
- Explicación para personas: ${issuer}/seguridad

## Comprobaciones antes de terminar

- [ ] Entrar, recargar y volver al día siguiente: la persona sigue dentro.
- [ ] Rechazar un permiso o cerrar la ventana no rompe la página.
- [ ] Cortar la red al renovar no cierra la sesión.
- [ ] Con dos dispositivos, salir en uno no cierra el otro.
- [ ] Ningún secreto ni token aparece en el navegador (cliente confidencial), en URLs o en registros.
`;
}
