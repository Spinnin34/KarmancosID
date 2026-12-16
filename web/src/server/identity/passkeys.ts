import { createHmac } from "node:crypto";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { empty, json, readJson } from "./http";
import { consumeRateLimit, describeDevice, logAudit } from "./operations";
import { getIssuer } from "./security";
import {
  addSessionCookies, loadSession, requireAuthenticated, requireCsrf, requireRecentAuthentication, type SessionContext,
} from "./session";
import { completeSignIn, keepAuthorization } from "./sign-in";
import { getStore } from "./storage";
import { HttpError, type IdentityPasskey, type IdentitySession, type IdentityUser } from "./types";

type ChallengePurpose = NonNullable<IdentitySession["webauthnChallenge"]>["purpose"];
type RegistrationResponse = Parameters<typeof verifyRegistrationResponse>[0]["response"];
type AuthenticationResponse = Parameters<typeof verifyAuthenticationResponse>[0]["response"];

const MAX_PASSKEYS = 20;
const CEREMONY_TIMEOUT_MS = 5 * 60_000;
const INVALID_PASSKEY = "No se pudo comprobar la llave de acceso. Prueba otra vez o usa tu contraseña.";
const INVALID_REGISTRATION = "El dispositivo no pudo crear una llave válida. Inténtalo otra vez.";

export async function passkeyEndpoint(request: Request, path: string): Promise<Response | null> {
  const method = request.method.toUpperCase();
  if (path === "/api/auth/passkey/options" && method === "POST") return signInOptions(request);
  if (path === "/api/auth/passkey/verify" && method === "POST") return signIn(request);
  if (path === "/api/auth/reauthenticate/passkey/options" && method === "POST") return reauthenticationOptions(request);
  if (path === "/api/auth/reauthenticate/passkey" && method === "POST") return reauthenticate(request);
  if (path === "/api/account/passkeys" && method === "GET") return list(request);
  if (path === "/api/account/passkeys/options" && method === "POST") return registrationOptions(request);
  if (path === "/api/account/passkeys" && method === "POST") return register(request);
  const match = path.match(/^\/api\/account\/passkeys\/([A-Za-z0-9_-]{1,1400})$/);
  if (match && method === "PATCH") return rename(request, match[1]);
  if (match && method === "DELETE") return remove(request, match[1]);
  return null;
}

/** The relying party is the identity origin itself, so a passkey can never be used on a look-alike domain. */
function relyingParty() {
  const origin = getIssuer();
  return { origin, id: new URL(origin).hostname };
}

async function rememberChallenge(context: SessionContext, value: string, purpose: ChallengePurpose) {
  const { collections } = await getStore();
  const webauthnChallenge = { value, purpose, expiresAt: new Date(Date.now() + CEREMONY_TIMEOUT_MS) };
  await collections.sessions.updateOne({ _id: context.session._id }, { $set: { webauthnChallenge } });
}

/** Reads and removes the challenge in one step, so a captured response cannot be replayed. */
async function consumeChallenge(context: SessionContext, purpose: ChallengePurpose): Promise<string> {
  const { collections } = await getStore();
  const previous = await collections.sessions.findOneAndUpdate(
    { _id: context.session._id, webauthnChallenge: { $exists: true } },
    { $unset: { webauthnChallenge: "" } },
    { returnDocument: "before" },
  );
  delete context.session.webauthnChallenge;
  const challenge = previous?.webauthnChallenge;
  if (!challenge || challenge.purpose !== purpose || challenge.expiresAt <= new Date()) {
    throw new HttpError(410, "La comprobación ha caducado. Inténtalo otra vez.", "challenge_expired");
  }
  return challenge.value;
}

async function signInOptions(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  const rate = await consumeRateLimit(request, "passkey-options", "all", 60, 15 * 60_000);
  if (!rate.allowed) throw new HttpError(429, "Demasiados intentos. Espera un poco antes de volver a probar.");
  // No account is named and no credential ids are listed: the device offers the passkeys it already holds.
  const options = await generateAuthenticationOptions({ rpID: relyingParty().id, userVerification: "required", timeout: CEREMONY_TIMEOUT_MS });
  await rememberChallenge(context, options.challenge, "sign-in");
  const headers = new Headers();
  addSessionCookies(headers, context);
  return json(options, 200, headers);
}

async function signIn(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  const rate = await consumeRateLimit(request, "passkey-sign-in", "all", 20, 15 * 60_000);
  if (!rate.allowed) throw new HttpError(429, "Demasiados intentos. Espera un poco antes de volver a probar.");
  const input = await readJson(request);
  const user = await verifyAssertion(context, input.response, "sign-in");
  keepAuthorization(context, input.continueAuthorization === true);
  // User verification (biometrics or device PIN) plus possession of the key covers both factors.
  return completeSignIn(request, context, user, {
    methods: ["hwk", "user", "mfa"], secondFactorVerified: true, audit: "account.signed_in_passkey",
  });
}

async function reauthenticationOptions(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requireAuthenticated(context);
  const { collections } = await getStore();
  const passkeys = await collections.passkeys.find({ userId: context.user._id }).toArray();
  if (!passkeys.length) throw new HttpError(409, "Todavía no tienes llaves de acceso.");
  const options = await generateAuthenticationOptions({
    rpID: relyingParty().id, userVerification: "required", timeout: CEREMONY_TIMEOUT_MS,
    allowCredentials: passkeys.map((item) => ({ id: item._id, transports: item.transports })),
  });
  await rememberChallenge(context, options.challenge, "reauthenticate");
  return json(options);
}

async function reauthenticate(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requireAuthenticated(context);
  const rate = await consumeRateLimit(request, "reauthenticate", context.user._id, 10, 15 * 60_000);
  if (!rate.allowed) throw new HttpError(429, "Demasiados intentos. Espera antes de volver a probar.");
  const input = await readJson(request);
  const user = await verifyAssertion(context, input.response, "reauthenticate");
  if (user._id !== context.user._id) throw new HttpError(403, "Esa llave pertenece a otra cuenta.");
  const { collections } = await getStore();
  await collections.sessions.updateOne({ _id: context.session._id }, { $set: { authenticatedAt: new Date() } });
  return empty();
}

async function verifyAssertion(context: SessionContext, response: unknown, purpose: ChallengePurpose): Promise<IdentityUser> {
  const expectedChallenge = await consumeChallenge(context, purpose);
  const id = response && typeof response === "object" && "id" in response && typeof response.id === "string" ? response.id : "";
  if (!id || id.length > 1400) throw new HttpError(400, INVALID_PASSKEY);
  const { collections } = await getStore();
  const passkey = await collections.passkeys.findOne({ _id: id });
  if (!passkey) throw new HttpError(401, "Esta llave ya no está registrada. Entra con tu contraseña.", "unknown_passkey");

  const rp = relyingParty();
  const result = await verifyAuthenticationResponse({
    response: response as AuthenticationResponse, expectedChallenge, expectedOrigin: rp.origin, expectedRPID: rp.id,
    credential: {
      id: passkey._id, publicKey: keyBytes(passkey.publicKey), counter: passkey.counter, transports: passkey.transports,
    },
    requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified) throw new HttpError(401, INVALID_PASSKEY);

  const user = await collections.users.findOne({ _id: passkey.userId, active: true }, { projection: { profilePicture: 0 } });
  if (!user) throw new HttpError(401, INVALID_PASSKEY);
  await collections.passkeys.updateOne({ _id: passkey._id }, { $set: {
    counter: result.authenticationInfo.newCounter, backedUp: result.authenticationInfo.credentialBackedUp, lastUsedAt: new Date(),
  } });
  return user;
}

async function list(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireAuthenticated(context);
  const { collections } = await getStore();
  const passkeys = await collections.passkeys.find({ userId: context.user._id }).sort({ createdAt: -1 }).toArray();
  return json(passkeys.map(passkeyView));
}

async function registrationOptions(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requireRecentAuthentication(context);
  const { collections } = await getStore();
  const existing = await collections.passkeys.find({ userId: context.user._id }).toArray();
  if (existing.length >= MAX_PASSKEYS) throw new HttpError(409, `Puedes guardar hasta ${MAX_PASSKEYS} llaves. Elimina una para añadir otra.`);
  const options = await generateRegistrationOptions({
    rpName: "Karmancos ID", rpID: relyingParty().id,
    userName: context.user.username, userDisplayName: context.user.displayName, userID: userHandle(context.user),
    attestationType: "none", timeout: CEREMONY_TIMEOUT_MS,
    excludeCredentials: existing.map((item) => ({ id: item._id, transports: item.transports })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await rememberChallenge(context, options.challenge, "register");
  return json(options);
}

async function register(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requireRecentAuthentication(context);
  const input = await readJson(request);
  const expectedChallenge = await consumeChallenge(context, "register");
  const rp = relyingParty();
  const result = await verifyRegistrationResponse({
    response: input.response as RegistrationResponse, expectedChallenge, expectedOrigin: rp.origin, expectedRPID: rp.id, requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified) throw new HttpError(400, INVALID_REGISTRATION);

  const { credential, credentialDeviceType, credentialBackedUp, aaguid } = result.registrationInfo;
  const { collections } = await getStore();
  if (await collections.passkeys.findOne({ _id: credential.id })) throw new HttpError(409, "Esa llave ya está registrada.");
  const passkey: IdentityPasskey = {
    _id: credential.id, userId: context.user._id, publicKey: Buffer.from(credential.publicKey), counter: credential.counter,
    transports: (credential.transports ?? []).map(String), deviceType: credentialDeviceType, backedUp: credentialBackedUp, aaguid,
    name: passkeyName(input.name) ?? describeDevice(request.headers.get("user-agent")), createdAt: new Date(),
  };
  await collections.passkeys.insertOne(passkey);
  await logAudit(context.user.email, "account.passkey_added", passkey.name, request);
  return json(passkeyView(passkey), 201);
}

async function rename(request: Request, id: string): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requireAuthenticated(context);
  const name = passkeyName((await readJson(request)).name);
  if (!name) throw new HttpError(400, "Escribe un nombre para la llave.");
  const { collections } = await getStore();
  const result = await collections.passkeys.updateOne({ _id: id, userId: context.user._id }, { $set: { name } });
  if (!result.matchedCount) throw new HttpError(404, "No se encontró esa llave.");
  return empty();
}

async function remove(request: Request, id: string): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requireRecentAuthentication(context);
  const { collections } = await getStore();
  const removed = await collections.passkeys.findOneAndDelete({ _id: id, userId: context.user._id });
  if (!removed) throw new HttpError(404, "No se encontró esa llave.");
  await logAudit(context.user.email, "account.passkey_removed", removed.name, request);
  return empty();
}

function passkeyName(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 60) : null;
}

function passkeyView(passkey: IdentityPasskey) {
  return {
    id: passkey._id, name: passkey.name, synced: passkey.backedUp, createdAt: passkey.createdAt, lastUsedAt: passkey.lastUsedAt ?? null,
  };
}

/** Opaque handle stored on the authenticator. It must not reveal the account. */
function userHandle(user: IdentityUser): Uint8Array<ArrayBuffer> {
  const secret = process.env.KARMANCOS_SUBJECT_HMAC_SECRET;
  if (!secret) throw new Error("Identity subject signing secret is missing or too short.");
  return Uint8Array.from(createHmac("sha256", secret).update(`passkey-user\0${user._id}`).digest());
}

function keyBytes(value: IdentityPasskey["publicKey"]): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(value instanceof Uint8Array ? value : value.value());
}
