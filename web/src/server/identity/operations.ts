import { randomUUID } from "node:crypto";
import { MongoServerError } from "mongodb";
import { getStore } from "./storage";
import { normalizeEmail, sha256 } from "./security";
import { clientNetwork } from "./http";

export async function logAudit(actorEmail: string, action: string, subject: string, request?: Request) {
  const { collections } = await getStore();
  await collections.audit.insertOne({
    _id: randomUUID(), actorEmail: normalizeEmail(actorEmail), action, subject, occurredAt: new Date(),
    ...(request ? { device: describeDevice(request.headers.get("user-agent")) } : {}),
  });
}

export const SIGN_IN_ACTIONS = ["account.created", "account.signed_in", "account.signed_in_passkey", "account.mfa_recovery_code_used", "account.mfa_enabled"];

/** Records a completed sign-in and marks it when the account has history, but none of it from this kind of device. */
export async function logSignIn(actorEmail: string, action: string, request: Request) {
  const { collections } = await getStore();
  const history = { actorEmail: normalizeEmail(actorEmail), action: { $in: SIGN_IN_ACTIONS } };
  const device = describeDevice(request.headers.get("user-agent"));
  // Events saved before devices were recorded say nothing, so they never turn a familiar device into a new one.
  const [seen, known] = await Promise.all([
    collections.audit.findOne({ ...history, device }, { projection: { _id: 1 } }),
    collections.audit.findOne({ ...history, device: { $exists: true } }, { projection: { _id: 1 } }),
  ]);
  await collections.audit.insertOne({
    _id: randomUUID(), actorEmail: history.actorEmail, action, subject: history.actorEmail, occurredAt: new Date(), device,
    ...(known && !seen ? { newDevice: true } : {}),
  });
}

function rateLimitKey(request: Request, kind: string, subject: string, options: { perIp?: boolean }) {
  return sha256(`${kind}\0${options.perIp === false ? "*" : clientNetwork(request)}\0${subject}`);
}

/** Gives back an attempt that turned out to be legitimate. Counting first and refunding later leaves no gap for parallel requests. */
export async function refundRateLimit(request: Request, kind: string, subject: string, options: { perIp?: boolean } = {}) {
  const { collections } = await getStore();
  await collections.rateLimits.updateOne({ _id: rateLimitKey(request, kind, subject, options), requestCount: { $gt: 0 } }, [{ $set: { requestCount: { $add: ["$requestCount", -1] } } }]);
}

export async function consumeRateLimit(request: Request, kind: string, subject: string, limit: number, windowMs: number, options: { perIp?: boolean } = {}) {
  const { collections } = await getStore();
  const now = new Date();
  const cutoff = new Date(now.getTime() - windowMs);
  // Counting per address stops one noisy client; counting without it stops a distributed attack on one account.
  const key = rateLimitKey(request, kind, subject, options);
  const resetWindow = { $lte: [{ $ifNull: ["$windowStartedAt", new Date(0)] }, cutoff] };
  let bucket: Record<string, unknown> | null;
  const update = [{ $set: {
    windowStartedAt: { $cond: [resetWindow, now, "$windowStartedAt"] },
    requestCount: { $cond: [resetWindow, 1, { $add: [{ $ifNull: ["$requestCount", 0] }, 1] }] },
    expiresAt: new Date(now.getTime() + windowMs * 2),
  } }];
  try {
    bucket = await collections.rateLimits.findOneAndUpdate(
      { _id: key },
      update,
      { upsert: true, returnDocument: "after" },
    );
  } catch (error) {
    if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
    bucket = await collections.rateLimits.findOneAndUpdate(
      { _id: key },
      update,
      { returnDocument: "after" },
    );
  }
  const started = bucket?.windowStartedAt ? new Date(bucket.windowStartedAt as Date) : now;
  const count = Number(bucket?.requestCount ?? 1);
  return {
    allowed: count <= limit,
    retryAfterSeconds: Math.max(1, Math.ceil((started.getTime() + windowMs - now.getTime()) / 1000)),
  };
}

export function describeDevice(userAgent: string | null | undefined): string {
  if (!userAgent) return "Dispositivo desconocido";
  const browser = /Edg\//.test(userAgent) ? "Edge"
    : /OPR\//.test(userAgent) ? "Opera"
      : /Firefox\/|FxiOS\//.test(userAgent) ? "Firefox"
        : /Chrome\/|CriOS\//.test(userAgent) ? "Chrome"
          : /Safari\//.test(userAgent) ? "Safari" : "Navegador";
  const system = /iPhone/.test(userAgent) ? "iPhone"
    : /iPad/.test(userAgent) ? "iPad"
      : /Android/.test(userAgent) ? "Android"
        : /Windows/.test(userAgent) ? "Windows"
          : /Mac OS X/.test(userAgent) ? "macOS"
            : /CrOS/.test(userAgent) ? "ChromeOS"
              : /Linux/.test(userAgent) ? "Linux" : "";
  return system ? `${browser} en ${system}` : browser;
}
