import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { getStore } from "./storage";
import type { OAuthClient } from "./types";

/**
 * Groups the `sub` values an app receives. Reading it from the addresses on every sign-in meant that editing an origin
 * gave everyone a new `sub`, so clients store it once; this only works it out for older records.
 */
export function subjectSector(client: Pick<OAuthClient, "sectorIdentifier" | "redirectUris" | "allowedOrigins" | "clientId">) {
  if (client.sectorIdentifier) return client.sectorIdentifier;
  const hosts = client.redirectUris.map((uri) => {
    try { return new URL(uri).hostname; } catch { return ""; }
  }).filter(Boolean).sort();
  return client.allowedOrigins?.slice().sort()[0] || hosts[0] || client.clientId;
}

export function reference(kind: "subject" | "totp" | "client", owner: string, context: string) {
  return kind + ":" + createHash("sha256").update(JSON.stringify([owner, context])).digest("hex");
}

function key() {
  const bytes = Buffer.from(process.env.KARMANCOS_MIGRATION_KEY_B64 || "", "base64");
  if (bytes.length !== 32) throw Error("Invalid continuity key");
  return bytes;
}

export function seal(id: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function openRecord(id: string, sealed: string) {
  const data = Buffer.from(sealed, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8");
}

export async function records() {
  return (await getStore()).db.collection<{ _id: string; sealed: string }>("identity_continuity_v1");
}

export async function preserved(id: string) {
  if (process.env.KARMANCOS_CONTINUITY !== "1") return null;
  const record = await (await records()).findOne({ _id: id });
  return record ? openRecord(id, record.sealed) : null;
}
