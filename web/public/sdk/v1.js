const DEFAULT_SCOPES = ["openid", "profile", "email"];
const CALLBACK_MESSAGE = "karmancos-id:authorization-response";
const POPUP_STATE_PREFIX = "p.";
const POPUP_WIDTH = 460;
const POPUP_HEIGHT = 680;
const RENEW_BEFORE_MS = 60_000;
const PREPARED_LIFETIME_MS = 10 * 60_000;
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
  session_expired: "Tu sesión ha terminado. Vuelve a entrar.",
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

function openWindow(url) {
  const left = Math.round(window.screenX + Math.max(0, (window.outerWidth - POPUP_WIDTH) / 2));
  const top = Math.round(window.screenY + Math.max(0, (window.outerHeight - POPUP_HEIGHT) / 2.5));
  return window.open(url, "karmancos-id", `popup,width=${POPUP_WIDTH},height=${POPUP_HEIGHT},left=${left},top=${top}`);
}

/** Private browsing and strict settings can make the storage throw; the session then lasts as long as the page. */
function openStorage(kind) {
  if (kind === "memory") return null;
  if (kind !== "local" && kind !== "session") throw new KarmancosIDError("invalid_configuration", "`storage` debe ser \"memory\", \"session\" o \"local\".");
  try { return kind === "local" ? window.localStorage : window.sessionStorage; } catch { return null; }
}

export function createKarmancosID({ issuer, clientId, redirectUri, scopes = DEFAULT_SCOPES, storage = "memory" }) {
  const normalizedIssuer = issuer.replace(/\/+$/, "");
  const callback = new URL(redirectUri);
  if (callback.origin !== window.location.origin) throw new KarmancosIDError("invalid_configuration", "El callback debe pertenecer al origen de esta aplicación.");
  const store = openStorage(storage);
  const storageKey = `karmancos-id:session:${normalizedIssuer}:${clientId}`;
  const listeners = new Set();
  // Renewing gives a new session object; these let the one the app kept lead to the current tokens.
  const refreshTokens = new WeakMap();
  const successors = new WeakMap();
  const renewals = new WeakMap();
  let metadataRequest;
  let activePopup;
  let prepared;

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

  function createSession(tokens, user) {
    const session = Object.freeze({
      user, accessToken: tokens.access_token, idToken: tokens.id_token, tokenType: tokens.token_type, expiresIn: tokens.expires_in,
      expiresAt: tokens.expires_at ?? Date.now() + tokens.expires_in * 1000, scopes: String(tokens.scope ?? "").split(" ").filter(Boolean),
    });
    if (tokens.refresh_token) refreshTokens.set(session, tokens.refresh_token);
    return session;
  }

  function readStored() {
    try {
      const saved = JSON.parse(store?.getItem(storageKey) ?? "null");
      return saved?.tokens?.access_token && saved.user?.sub ? saved : null;
    } catch { return null; }
  }

  function writeStored(session) {
    try {
      if (!session) { store?.removeItem(storageKey); return; }
      store?.setItem(storageKey, JSON.stringify({ user: session.user, tokens: {
        access_token: session.accessToken, id_token: session.idToken, token_type: session.tokenType, expires_in: session.expiresIn,
        expires_at: session.expiresAt, scope: session.scopes.join(" "), refresh_token: refreshTokens.get(session),
      } }));
    } catch { /* A full or blocked storage only means signing in again after closing the page. */ }
  }

  const announce = (session) => listeners.forEach((listener) => listener(session));

  function current(session) {
    let latest = session;
    while (successors.has(latest)) latest = successors.get(latest);
    return latest;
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
    const session = createSession(tokens, user);
    writeStored(session);
    announce(session);
    return session;
  }

  /** Everything the authorization request needs, worked out before the click so the window can open at its final address. */
  async function prepare() {
    const state = randomValue();
    const nonce = randomValue();
    const verifier = randomValue(48);
    return { state, nonce, verifier, codeChallenge: await challenge(verifier), config: await metadata(), createdAt: Date.now() };
  }

  function warmUp() {
    if (!globalThis.crypto?.subtle) return;
    prepare().then((ready) => { prepared = ready; }, () => undefined);
  }

  function takePrepared() {
    const ready = prepared;
    prepared = undefined;
    return ready && Date.now() - ready.createdAt < PREPARED_LIFETIME_MS ? ready : undefined;
  }

  function authorizationUrl({ state, nonce, codeChallenge, config }, { usePopup, prompt, loginHint, maxAge }) {
    const params = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirectUri,
      scope: [...new Set(["openid", ...scopes])].join(" "), state: (usePopup ? POPUP_STATE_PREFIX : "") + state, nonce,
      code_challenge: codeChallenge, code_challenge_method: "S256" });
    if (usePopup) params.set("display", "popup");
    if (prompt) params.set("prompt", prompt);
    if (loginHint) params.set("login_hint", loginHint);
    if (maxAge !== undefined) params.set("max_age", String(maxAge));
    return `${config.authorization_endpoint}?${params}`;
  }

  async function openSignIn({ mode = "popup", prompt, loginHint, maxAge, timeoutMs = 300000 } = {}) {
    if (!globalThis.crypto?.subtle) throw new KarmancosIDError("insecure_context", "El inicio seguro requiere HTTPS y WebCrypto.");
    // Opening must happen before any await, or the browser treats the window as unwanted and blocks it.
    if (mode === "popup" && activePopup && !activePopup.closed) activePopup.close();
    const options = { prompt, loginHint, maxAge };
    let request = takePrepared();
    // A blank window that jumps to another site is what pop-up blockers and antivirus look for, so it is the last resort.
    const popup = mode === "popup" ? openWindow(request ? authorizationUrl(request, { ...options, usePopup: true }) : "about:blank") : null;
    activePopup = popup ?? undefined;
    const usePopup = Boolean(popup);
    if (!request) {
      try {
        request = await prepare();
        popup?.location.replace(authorizationUrl(request, { ...options, usePopup }));
      } catch (error) {
        popup?.close();
        throw error;
      }
    }
    const { nonce, verifier, config } = request;
    const state = (usePopup ? POPUP_STATE_PREFIX : "") + request.state;

    if (!usePopup) {
      sessionStorage.setItem(`karmancos-id:${state}`, JSON.stringify({ verifier, nonce }));
      window.location.assign(authorizationUrl(request, { ...options, usePopup }));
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
    });
    return finish(checkResponse(response), verifier, nonce, config);
  }

  function signIn(options) {
    // Each request is used once, so the next click needs a new one ready.
    return openSignIn(options).finally(warmUp);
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

  async function renew(session) {
    const saved = readStored();
    // Another tab may have renewed already, and its tokens are as good as new ones.
    const shared = saved?.user.sub === session.user.sub ? saved : null;
    if (shared && shared.tokens.access_token !== session.accessToken && shared.tokens.expires_at > Date.now() + RENEW_BEFORE_MS) {
      const next = createSession(shared.tokens, shared.user);
      successors.set(session, next);
      return next;
    }
    const refreshToken = shared?.tokens.refresh_token ?? refreshTokens.get(session);
    if (!refreshToken) throw new KarmancosIDError("session_expired", ERROR_MESSAGES.session_expired);
    const config = await metadata();
    const offline = (cause) => new KarmancosIDError("network", "No se pudo conectar con Karmancos ID.", { cause });
    const response = await fetch(config.token_endpoint, {
      method: "POST", credentials: "omit", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken }),
    }).catch((cause) => { throw offline(cause); });
    const tokens = await response.json().catch(() => ({}));
    if (tokens.error === "invalid_grant") {
      // The only answer that means the person is signed out. Anything else is a failure worth trying again.
      if (readStored()?.tokens.refresh_token === refreshToken) writeStored(null);
      refreshTokens.delete(session);
      announce(null);
      throw new KarmancosIDError("session_expired", ERROR_MESSAGES.session_expired);
    }
    if (!response.ok || !tokens.access_token || !tokens.id_token) throw offline();
    const user = await verifyIdToken(tokens.id_token, { issuer: normalizedIssuer, clientId, nonce: undefined, jwksUri: config.jwks_uri });
    if (user.sub !== session.user.sub) throw new KarmancosIDError("invalid_response", "La respuesta pertenece a otra cuenta.");
    const next = createSession(tokens, user);
    successors.set(session, next);
    // Signing out, or in with another account, in a different tab while this was on its way must win.
    if (readStored()?.user.sub === user.sub) writeStored(next);
    announce(next);
    return next;
  }

  /** Returns a session with a token that works now. `force` skips the clock, for a token the server has refused. */
  function refresh(session, { force = false } = {}) {
    const latest = current(session);
    if (!force && latest.expiresAt > Date.now() + RENEW_BEFORE_MS) return Promise.resolve(latest);
    let renewal = renewals.get(latest);
    if (!renewal) {
      const run = () => renew(latest);
      // One tab at a time, so two of them do not spend the same refresh token.
      renewal = (store && globalThis.navigator?.locks ? navigator.locks.request(storageKey, run) : run()).finally(() => renewals.delete(latest));
      renewals.set(latest, renewal);
    }
    return renewal;
  }

  /** The session saved by a previous visit, or `null`. Without connection it still returns it: being offline is not being signed out. */
  async function restore() {
    const saved = readStored();
    if (!saved) return null;
    const session = createSession(saved.tokens, saved.user);
    try { return await refresh(session); } catch (error) {
      if (error.code === "session_expired") return null;
      return session;
    }
  }

  async function getAccessToken(session) {
    return (await refresh(session)).accessToken;
  }

  function onSessionChange(listener) {
    listeners.add(listener);
    const follow = (event) => {
      if (event.key !== storageKey && event.key !== null) return;
      const saved = readStored();
      listener(saved ? createSession(saved.tokens, saved.user) : null);
    };
    if (store) window.addEventListener("storage", follow);
    return () => { listeners.delete(listener); window.removeEventListener("storage", follow); };
  }

  async function request(session, path, options = {}) {
    // An old token is still sent when it cannot be renewed: the server has the last word, and its error is clearer.
    const active = await refresh(session).catch((error) => { if (error.code === "session_expired") return current(session); throw error; });
    try { return await send(active, path, options); } catch (error) {
      if (error.code !== "invalid_token" || !refreshTokens.has(active)) throw error;
      return send(await refresh(active, { force: true }), path, options);
    }
  }

  async function send(session, path, { method = "GET", body } = {}) {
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

  async function revokeToken(token) {
    const config = await metadata();
    await fetch(config.revocation_endpoint, {
      method: "POST", credentials: "omit", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: clientId, token }),
    });
  }

  /** Ends this app's access. Revoking the refresh token also ends the access tokens that came with it. */
  async function revoke(session) {
    const latest = current(session);
    const saved = readStored();
    const refreshToken = (saved?.user.sub === latest.user.sub ? saved.tokens.refresh_token : undefined) ?? refreshTokens.get(latest);
    writeStored(null);
    refreshTokens.delete(latest);
    announce(null);
    await revokeToken(refreshToken ?? latest.accessToken);
  }

  /**
   * Signs out of this app. With `everywhere` it also goes to Karmancos ID, which asks the person and closes the
   * session of this device in every app; `returnTo` must be registered as a post-logout address.
   */
  async function signOut(session, { everywhere = false, returnTo } = {}) {
    const { idToken } = current(session);
    // Without connection the person still leaves this app.
    await revoke(session).catch(() => undefined);
    if (!everywhere) return;
    const config = await metadata();
    const params = new URLSearchParams({ client_id: clientId, id_token_hint: idToken, ...(returnTo ? { post_logout_redirect_uri: returnTo } : {}) });
    window.location.assign(`${config.end_session_endpoint}?${params}`);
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
    return () => host.remove();
  }

  warmUp();
  return Object.freeze({
    signIn, completeRedirect, renderButton, data, revoke, signOut, restore, refresh, getAccessToken, onSessionChange,
    userInfo: (session) => request(session, "/userinfo"),
  });
}
