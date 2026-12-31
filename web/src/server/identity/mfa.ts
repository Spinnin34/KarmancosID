import { preserved, reference } from "./continuity";
import { getStore } from "./storage";
import { consumeRateLimit, logAudit, refundRateLimit } from "./operations";
import { addSessionCookies, loadSession, requireCsrf, requirePasswordAuthenticated, requireRecentAuthentication, rotateSession, saveSession } from "./session";
import { completeSignIn, destinationFor } from "./sign-in";
import { empty, json, readJson, requireString } from "./http";
import { createRecoveryCodes, decryptTotpSecret, encryptTotpSecret, normalizeRecoveryCode, createTotpSecret, totpStepForCode, totpUri } from "./totp";
import { HttpError } from "./types";
import { sha256 } from "./security";

const SETUP_LIFETIME_MS = 10 * 60_000;

export async function mfaEndpoint(request: Request, path: string): Promise<Response | null> {
  if (path === "/api/auth/mfa/setup" && request.method === "GET") return beginSetup(request);
  if (path === "/api/auth/mfa/setup/verify" && request.method === "POST") return verifySetup(request);
  if (path === "/api/auth/mfa/verify" && request.method === "POST") return verifyLogin(request);
  if (path === "/api/auth/mfa/recovery-codes" && request.method === "POST") return renewRecoveryCodes(request);
  if (path === "/api/auth/mfa/disable" && request.method === "POST") return disable(request);
  return null;
}

async function beginSetup(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requirePasswordAuthenticated(context);
  if (context.user.mfaEnabledAt && context.user.mfaTotpSecretEncrypted) {
    throw new HttpError(409, "La verificación en dos pasos ya está activa.");
  }
  // Administrators arrive here straight from their password; anyone else is changing an open account.
  if (context.user.role !== "ADMIN") requireRecentAuthentication(context);

  const now = new Date();
  let secret: string;
  if (context.session.pendingMfaSecretEncrypted && context.session.pendingMfaSecretExpiresAt && context.session.pendingMfaSecretExpiresAt > now) {
    secret = decryptTotpSecret(context.session.pendingMfaSecretEncrypted);
  } else {
    secret = createTotpSecret();
    context.session.pendingMfaSecretEncrypted = encryptTotpSecret(secret);
    context.session.pendingMfaSecretExpiresAt = new Date(now.getTime() + SETUP_LIFETIME_MS);
    await saveSession(context);
  }

  return json({
    secret,
    uri: totpUri(secret, context.user.username),
    expiresAt: context.session.pendingMfaSecretExpiresAt,
  }, 200, { "Cache-Control": "no-store" });
}

async function verifySetup(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requirePasswordAuthenticated(context);
  const rate = await consumeRateLimit(request, "admin-mfa-setup", context.user._id, 8, 15 * 60_000);
  if (!rate.allowed) throw new HttpError(429, "Demasiados intentos. Espera antes de volver a probar.");
  const now = new Date();
  const encrypted = context.session.pendingMfaSecretEncrypted;
  if (!encrypted || !context.session.pendingMfaSecretExpiresAt || context.session.pendingMfaSecretExpiresAt <= now) {
    throw new HttpError(410, "La configuración ha caducado. Vuelve a iniciar el proceso.");
  }

  const input = await readJson(request);
  const code = requireString(input.code, "code", 6);
  const secret = decryptTotpSecret(encrypted);
  const step = totpStepForCode(secret, code, now.getTime());
  if (step === null) throw new HttpError(400, "El código no es correcto. Comprueba la hora de tu dispositivo.");

  const recoveryCodes = createRecoveryCodes();
  const { collections } = await getStore();
  const result = await collections.users.updateOne(
    { _id: context.user._id, mfaEnabledAt: { $exists: false } },
    { $set: {
      mfaTotpSecretEncrypted: encrypted,
      mfaEnabledAt: now,
      mfaLastUsedStep: step,
      mfaRecoveryCodeHashes: recoveryCodes.map((value) => sha256(normalizeRecoveryCode(value))),
    } },
  );
  if (result.modifiedCount !== 1) throw new HttpError(409, "La verificación en dos pasos ya está configurada. Inicia sesión otra vez.");

  delete context.session.pendingMfaSecretEncrypted;
  delete context.session.pendingMfaSecretExpiresAt;
  const authenticated = await rotateSession(request, context, context.user, { mfaVerifiedAt: now, methods: ["pwd", "otp", "mfa"] });
  const headers = new Headers();
  addSessionCookies(headers, authenticated);
  await logAudit(context.user.email, "account.mfa_enabled", context.user._id, request);
  headers.set("Cache-Control", "no-store");
  return json({ recoveryCodes, next: destinationFor(authenticated, context.user) }, 200, headers);
}

async function verifyLogin(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requirePasswordAuthenticated(context);
  if (!context.user.mfaEnabledAt || !context.user.mfaTotpSecretEncrypted) {
    throw new HttpError(409, "Primero tienes que configurar la verificación en dos pasos.");
  }

  const rate = await consumeRateLimit(request, "admin-mfa", context.user._id, 8, 15 * 60_000);
  if (!rate.allowed) throw new HttpError(429, "Demasiados intentos. Espera antes de volver a probar.");

  const input = await readJson(request);
  const submitted = requireString(input.code, "code", 32);
  const { collections } = await getStore();
  const normalizedRecoveryCode = normalizeRecoveryCode(submitted);
  let usedRecoveryCode = false;

  if (/^\d{6}$/.test(submitted)) {
    // Six digits can be guessed from many addresses at once. Recovery codes cannot, so they stay out of this limit and
    // still let the owner in while someone else is using it up.
    const accountRate = await consumeRateLimit(request, "mfa-account", context.user._id, 20, 60 * 60_000, { perIp: false });
    if (!accountRate.allowed) throw new HttpError(429, "Demasiados códigos incorrectos en esta cuenta. Espera antes de volver a probar, o usa un código de recuperación o una llave de acceso.");
    const encrypted = context.user.mfaTotpSecretEncrypted;
    const secret = await preserved(reference("totp", context.user._id, encrypted)) ?? decryptTotpSecret(encrypted);
    const step = totpStepForCode(secret, submitted, Date.now());
    if (step === null) throw new HttpError(401, "El código no coincide. Comprueba la hora automática de tu dispositivo y vuelve a intentarlo.");
    if (context.user.mfaLastUsedStep !== undefined && step <= context.user.mfaLastUsedStep) {
      throw new HttpError(401, "Este código ya se ha utilizado. Espera a que aparezca uno nuevo y vuelve a intentarlo.");
    }
    const consumed = await collections.users.updateOne(
      {
        _id: context.user._id,
        mfaEnabledAt: { $exists: true },
        $or: [{ mfaLastUsedStep: { $lt: step } }, { mfaLastUsedStep: { $exists: false } }],
      },
      { $set: { mfaLastUsedStep: step } },
    );
    if (consumed.modifiedCount !== 1) throw new HttpError(401, "El código no es válido o ya se ha utilizado.");
    await refundRateLimit(request, "mfa-account", context.user._id, { perIp: false });
  } else {
    if (!/^[A-F0-9]{16}$/.test(normalizedRecoveryCode)) throw new HttpError(401, "El código no es válido.");
    const recoveryHash = sha256(normalizedRecoveryCode);
    const consumed = await collections.users.updateOne(
      { _id: context.user._id, mfaRecoveryCodeHashes: recoveryHash },
      { $pull: { mfaRecoveryCodeHashes: recoveryHash } },
    );
    if (consumed.modifiedCount !== 1) throw new HttpError(401, "El código no es válido o ya se ha utilizado.");
    usedRecoveryCode = true;
  }

  return completeSignIn(request, context, context.user, {
    methods: ["pwd", usedRecoveryCode ? "rcv" : "otp", "mfa"], secondFactorVerified: true,
    audit: usedRecoveryCode ? "account.mfa_recovery_code_used" : "account.signed_in",
  });
}

async function renewRecoveryCodes(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requireRecentAuthentication(context);
  if (!context.user.mfaEnabledAt) throw new HttpError(409, "Primero activa la verificación en dos pasos.");
  const recoveryCodes = createRecoveryCodes();
  const { collections } = await getStore();
  await collections.users.updateOne({ _id: context.user._id }, {
    $set: { mfaRecoveryCodeHashes: recoveryCodes.map((value) => sha256(normalizeRecoveryCode(value))) },
  });
  await logAudit(context.user.email, "account.mfa_recovery_codes_renewed", context.user._id, request);
  return json({ recoveryCodes });
}

async function disable(request: Request): Promise<Response> {
  const context = await loadSession(request);
  requireCsrf(request, context);
  requireRecentAuthentication(context);
  if (context.user.role === "ADMIN") throw new HttpError(409, "Las cuentas administradoras necesitan la verificación en dos pasos.");
  const { collections } = await getStore();
  await collections.users.updateOne({ _id: context.user._id }, {
    $unset: { mfaTotpSecretEncrypted: "", mfaEnabledAt: "", mfaLastUsedStep: "", mfaRecoveryCodeHashes: "" },
  });
  await logAudit(context.user.email, "account.mfa_disabled", context.user._id, request);
  return empty();
}
