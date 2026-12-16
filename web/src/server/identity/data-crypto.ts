import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

const DEDICATED_KEY_FORMAT = "d1k";
const DERIVED_KEY_FORMAT = "d1h";
const PICTURE_TOKEN_PURPOSE = "picture-token";

/** Encrypts account data. `context` binds the ciphertext to its record, so values cannot be swapped between rows. */
export function encryptData(value: string, context: string): string {
  const format = process.env.KARMANCOS_DATA_ENCRYPTION_KEY_B64 ? DEDICATED_KEY_FORMAT : DERIVED_KEY_FORMAT;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dataKey(format), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [format, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptData(value: string, context: string): string {
  const [format, iv, tag, ciphertext, extra] = value.split(".");
  if ((format !== DEDICATED_KEY_FORMAT && format !== DERIVED_KEY_FORMAT) || !iv || !tag || ciphertext === undefined || extra) {
    throw new Error("Invalid encrypted account data.");
  }
  const decipher = createDecipheriv("aes-256-gcm", dataKey(format), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * Public picture links must not carry the internal account id: two apps could compare it and undo pairwise subjects.
 * The token is stable for one app (so images stay cached) and different for every other app.
 */
export function pictureToken(userId: string, audience: string): string {
  const key = derivedKey(PICTURE_TOKEN_PURPOSE);
  const iv = createHmac("sha256", key).update(`${audience}\0${userId}`).digest().subarray(0, 12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(userId, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function userIdFromPictureToken(token: string): string | null {
  try {
    const payload = Buffer.from(token, "base64url");
    if (payload.length < 29 || payload.length > 160) return null;
    const decipher = createDecipheriv("aes-256-gcm", derivedKey(PICTURE_TOKEN_PURPOSE), payload.subarray(0, 12));
    decipher.setAuthTag(payload.subarray(12, 28));
    return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

function dataKey(format: string): Buffer {
  if (format === DERIVED_KEY_FORMAT) return derivedKey("account-data");
  const encoded = process.env.KARMANCOS_DATA_ENCRYPTION_KEY_B64;
  const key = encoded ? Buffer.from(encoded, "base64") : Buffer.alloc(0);
  if (key.length !== 32) throw new Error("Account data encryption key must decode to 32 bytes.");
  return key;
}

function derivedKey(purpose: string): Buffer {
  const secret = process.env.KARMANCOS_SUBJECT_HMAC_SECRET;
  if (!secret || secret.length < 32) throw new Error("Identity subject signing secret is missing or too short.");
  return Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.from("Karmancos ID", "utf8"), Buffer.from(`${purpose} v1`, "utf8"), 32));
}
