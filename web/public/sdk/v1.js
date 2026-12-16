const DEFAULT_SCOPES = ["openid", "profile", "email"];
const CALLBACK_MESSAGE = "karmancos-id:authorization-response";
const POPUP_STATE_PREFIX = "p.";
const POPUP_WIDTH = 460;
const POPUP_HEIGHT = 680;
const RESPONSE_PARAMETERS = ["code", "state", "iss", "error", "error_description", "error_uri", "session_state"];

/** `code` is stable and meant for logic; `message` is in Spanish and can be shown to people. */
export class KarmancosIDError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "KarmancosIDError";
    this.code = code;
  }
}

const ERROR_MESSAGES = {
  access_denied: "Has cancelado el acceso.",
  login_required: "Hace falta iniciar sesión.",
  consent_required: "Hace falta tu permiso para continuar.",
  invalid_scope: "La aplicación ha pedido un permiso que no tiene activado.",
};

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomValue(bytes = 32) {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function decodeSegment(value) {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJson(value) {
  return JSON.parse(new TextDecoder().decode(decodeSegment(value)));
}

async function challenge(verifier) {
  return base64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

async function verifyIdToken(token, { issuer, clientId, nonce, jwksUri }) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new KarmancosIDError("invalid_response", "El proveedor devolvió un ID token inválido.");
  const header = decodeJson(parts[0]);
  const claims = decodeJson(parts[1]);
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new KarmancosIDError("invalid_response", "Algoritmo de firma no admitido.");
  const response = await fetch(jwksUri, { credentials: "omit" });
  if (!response.ok) throw new KarmancosIDError("network", "No se pudieron validar las claves del proveedor.");
  const jwks = await response.json();
  const jwk = jwks.keys?.find((key) => key.kid === header.kid && key.kty === "RSA" && (!key.use || key.use === "sig"));
  if (!jwk) throw new KarmancosIDError("invalid_response", "La clave de firma del proveedor no está publicada.");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const verified = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decodeSegment(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const now = Date.now() / 1000;
  if (!verified || claims.iss !== issuer || !audience.includes(clientId) || typeof claims.sub !== "string" || !claims.sub
      || claims.nonce !== nonce || (claims.azp && claims.azp !== clientId)
      || (audience.length > 1 && claims.azp !== clientId)
      || !Number.isFinite(claims.iat) || claims.iat > now + 60
      || !Number.isFinite(claims.exp) || claims.exp <= now
      || (Number.isFinite(claims.nbf) && claims.nbf > now)) {
    throw new KarmancosIDError("invalid_response", "La respuesta de inicio de sesión no es válida.");
  }
  return claims;
}

function removeResponseFromUrl() {
  // The code must not stay in the history or reach third parties through the Referer header.
  const cleanUrl = new URL(window.location.href);
  RESPONSE_PARAMETERS.forEach((name) => cleanUrl.searchParams.delete(name));
  window.history.replaceState(null, "", cleanUrl);
}

/**
 * Call it on the registered callback page. Returns `true` when the page is the sign-in window and the answer was
 * handed to the app, and `false` when there is nothing to do (for example after a redirect sign-in).
 */
export function completePopup() {
  const params = new URL(window.location.href).searchParams;
  const state = params.get("state");
  const code = params.get("code");
  const error = params.get("error");
  if (!state?.startsWith(POPUP_STATE_PREFIX) || (!code && !error)) return false;
  const message = { type: CALLBACK_MESSAGE, state, code, error, iss: params.get("iss") };
  removeResponseFromUrl();
  window.opener?.postMessage(message, window.location.origin);
  // `Cross-Origin-Opener-Policy` cuts the link with the opener; the channel only reaches pages of this same origin.
  if (typeof BroadcastChannel === "function") {
    const channel = new BroadcastChannel(CALLBACK_MESSAGE);
    channel.postMessage(message);
    channel.close();
  }
  window.setTimeout(() => window.close(), 50);
  return true;
}

function openWindow() {
  const left = Math.round(window.screenX + Math.max(0, (window.outerWidth - POPUP_WIDTH) / 2));
  const top = Math.round(window.screenY + Math.max(0, (window.outerHeight - POPUP_HEIGHT) / 2.5));
  return window.open("about:blank", "karmancos-id", `popup,width=${POPUP_WIDTH},height=${POPUP_HEIGHT},left=${left},top=${top}`);
}

export function createKarmancosID({ issuer, clientId, redirectUri, scopes = DEFAULT_SCOPES }) {
  const normalizedIssuer = issuer.replace(/\/+$/, "");
  const callback = new URL(redirectUri);
  if (callback.origin !== window.location.origin) throw new KarmancosIDError("invalid_configuration", "El callback debe pertenecer al origen de esta aplicación.");
  let metadataRequest;
  let activePopup;

  function metadata() {
    metadataRequest ??= (async () => {
      const response = await fetch(`${normalizedIssuer}/.well-known/openid-configuration`, { credentials: "omit" })
        .catch((cause) => { throw new KarmancosIDError("network", "No se pudo conectar con Karmancos ID.", { cause }); });
      if (!response.ok) throw new KarmancosIDError("network", "No se pudo conectar con Karmancos ID.");
      const data = await response.json();
      if (data.issuer !== normalizedIssuer || !data.authorization_endpoint || !data.token_endpoint || !data.jwks_uri) {
        throw new KarmancosIDError("invalid_configuration", "Los metadatos OIDC no coinciden con el proveedor configurado.");
      }
      return data;
    })().catch((error) => { metadataRequest = undefined; throw error; });
    return metadataRequest;
  }

  function checkResponse({ code, error, iss }) {
    // RFC 9207: an answer that names another provider is an attempt to mix up two sign-ins.
    if (iss && iss !== normalizedIssuer) throw new KarmancosIDError("invalid_response", "La respuesta no procede de Karmancos ID.");
    if (error || !code) throw new KarmancosIDError(error || "invalid_response", ERROR_MESSAGES[error] ?? "No se pudo completar el inicio de sesión.");
    return code;
  }

  async function finish(code, verifier, nonce, config) {
    const response = await fetch(config.token_endpoint, {
      method: "POST", credentials: "omit",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code,
        redirect_uri: redirectUri, code_verifier: verifier }),
    }).catch((cause) => { throw new KarmancosIDError("network", "No se pudo conectar con Karmancos ID.", { cause }); });
    const tokens = await response.json().catch(() => ({}));
    if (!response.ok || !tokens.id_token || !tokens.access_token) throw new KarmancosIDError("invalid_response", "No se pudo completar el inicio de sesión.");
    const user = await verifyIdToken(tokens.id_token, { issuer: normalizedIssuer, clientId, nonce, jwksUri: config.jwks_uri });
    return Object.freeze({
      user, accessToken: tokens.access_token, idToken: tokens.id_token, tokenType: tokens.token_type, expiresIn: tokens.expires_in,
      expiresAt: Date.now() + tokens.expires_in * 1000, scopes: String(tokens.scope ?? "").split(" ").filter(Boolean),
    });
  }

  async function signIn({ mode = "popup", prompt, loginHint, maxAge, timeoutMs = 300000 } = {}) {
    if (!crypto?.subtle) throw new KarmancosIDError("insecure_context", "El inicio seguro requiere HTTPS y WebCrypto.");
    // Opening must happen before any await, or the browser treats the window as unwanted and blocks it.
    if (mode === "popup" && activePopup && !activePopup.closed) activePopup.close();
    const popup = mode === "popup" ? openWindow() : null;
    activePopup = popup ?? undefined;

    const usePopup = Boolean(popup);
    const state = (usePopup ? POPUP_STATE_PREFIX : "") + randomValue();
    const nonce = randomValue();
    const verifier = randomValue(48);
    let config;
    let url;
    try {
      config = await metadata();
      const params = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri,
        scope: [...new Set(["openid", ...scopes])].join(" "), state, nonce, code_challenge: await challenge(verifier), code_challenge_method: "S256" });
      if (usePopup) params.set("display", "popup");
      if (prompt) params.set("prompt", prompt);
      if (loginHint) params.set("login_hint", loginHint);
      if (maxAge !== undefined) params.set("max_age", String(maxAge));
      url = `${config.authorization_endpoint}?${params}`;
    } catch (error) {
      popup?.close();
      throw error;
    }

    if (!usePopup) {
      sessionStorage.setItem(`karmancos-id:${state}`, JSON.stringify({ verifier, nonce }));
      window.location.assign(url);
      return new Promise(() => {});
    }

    const response = await new Promise((resolve, reject) => {
      const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(CALLBACK_MESSAGE) : null;
      const timer = window.setTimeout(() => settle(() => reject(new KarmancosIDError("timeout", "El inicio de sesión agotó el tiempo de espera."))), timeoutMs);
      // In an isolated page the window looks closed as soon as it leaves this origin, so `closed` means nothing there.
      const poll = window.crossOriginIsolated ? undefined : window.setInterval(() => {
        if (!popup.closed) return;
        window.clearInterval(poll);
        // The answer may still be on its way when the window closes itself.
        window.setTimeout(() => settle(() => reject(new KarmancosIDError("popup_closed", "Has cerrado la ventana de inicio de sesión."))), 400);
      }, 300);
      let settled = false;
      function settle(done) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer); window.clearInterval(poll); window.removeEventListener("message", receive); channel?.close();
        done();
      }
      function receive(event) {
        if (event.origin !== callback.origin || event.data?.type !== CALLBACK_MESSAGE || event.data.state !== state) return;
        settle(() => resolve(event.data));
      }
      window.addEventListener("message", receive);
      if (channel) channel.onmessage = receive;
      popup.location.replace(url);
    });
    return finish(checkResponse(response), verifier, nonce, config);
  }

  async function completeRedirect() {
    const params = new URL(window.location.href).searchParams;
    const state = params.get("state");
    if (!state || (!params.get("code") && !params.get("error"))) throw new KarmancosIDError("invalid_response", "No se encontró una respuesta de autorización.");
    const key = `karmancos-id:${state}`;
    const stored = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (!stored) throw new KarmancosIDError("invalid_response", "La sesión de autorización ha caducado o no coincide.");
    removeResponseFromUrl();
    const code = checkResponse({ code: params.get("code"), error: params.get("error"), iss: params.get("iss") });
    const { verifier, nonce } = JSON.parse(stored);
    return finish(code, verifier, nonce, await metadata());
  }

  async function request(session, path, { method = "GET", body } = {}) {
    const response = await fetch(`${normalizedIssuer}${path}`, {
      method, credentials: "omit",
      headers: { Authorization: `Bearer ${session.accessToken}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch((cause) => { throw new KarmancosIDError("network", "No se pudo conectar con Karmancos ID.", { cause }); });
    if (response.status === 204) return undefined;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new KarmancosIDError(data.error ?? "request_failed", data.message ?? "No se pudo completar la petición.");
    return data;
  }

  const entryPath = (key) => `/api/v1/data/${encodeURIComponent(key)}`;
  const data = Object.freeze({
    async list(session) { return (await request(session, "/api/v1/data")).entries; },
    async get(session, key) {
      try { return (await request(session, entryPath(key))).value; } catch (error) {
        if (error.code === "not_found") return undefined;
        throw error;
      }
    },
    set(session, key, value, { label, shared = false, ifVersion } = {}) {
      return request(session, entryPath(key), { method: "PUT", body: { value, label, visibility: shared ? "shared" : "private", if_version: ifVersion } });
    },
    remove(session, key) { return request(session, entryPath(key), { method: "DELETE" }); },
    async shared(session, { clientId: source, key } = {}) {
      const query = new URLSearchParams({ ...(source ? { client_id: source } : {}), ...(key ? { key } : {}) });
      return (await request(session, `/api/v1/shared${query.size ? `?${query}` : ""}`)).entries;
    },
  });

  async function revoke(session) {
    const config = await metadata();
    await fetch(config.revocation_endpoint, {
      method: "POST", credentials: "omit", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, token: session.accessToken }),
    });
  }

  function renderButton(container, { text = "Continuar con Karmancos ID", theme = "light", onSuccess, onError, ...options } = {}) {
    const host = document.createElement("div");
    host.style.display = "inline-block";
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = "button{display:inline-flex;align-items:center;justify-content:center;gap:12px;min-height:44px;padding:0 20px 0 16px;border:1px solid #cfd4da;border-radius:12px;background:#fff;color:#15181d;font:600 15px/1 'Segoe UI',system-ui,sans-serif;cursor:pointer;transition:background-color .15s}"
      + "button:hover{background:#f4f5f7}button.dark{border-color:#343a42;background:#16191d;color:#f1f3f5}button.dark:hover{background:#1f2328}"
      + "button:focus-visible{outline:2px solid #c73650;outline-offset:3px}button:disabled{cursor:progress;opacity:.65}img{width:20px;height:20px}";
    const button = document.createElement("button");
    button.type = "button";
    button.className = theme === "dark" ? "dark" : "light";
    const mark = document.createElement("img");
    mark.src = `${normalizedIssuer}/images/karmancos-id-mark.png`;
    mark.alt = "";
    const label = document.createElement("span");
    label.textContent = text;
    button.append(mark, label);
    button.addEventListener("click", async () => {
      button.disabled = true;
      try { onSuccess?.(await signIn(options)); } catch (error) { onError?.(error); } finally { button.disabled = false; }
    });
    root.append(style, button);
    container.replaceChildren(host);
    // Warm up discovery so the window goes straight to the sign-in page.
    metadata().catch(() => undefined);
    return () => host.remove();
  }

  return Object.freeze({
    signIn, completeRedirect, renderButton, data, revoke,
    userInfo: (session) => request(session, "/userinfo"),
  });
}
