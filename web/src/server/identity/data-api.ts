import { authenticateAccessToken, corsHeaders, type AccessGrant } from "./access-token";
import { decryptData, encryptData } from "./data-crypto";
import { empty, json, readJson } from "./http";
import { consumeRateLimit } from "./operations";
import { sha256 } from "./security";
import { getStore } from "./storage";
import { HttpError, type AccountDataEntry } from "./types";

const MAX_VALUE_BYTES = 64 * 1024;
const MAX_APP_BYTES = 1024 * 1024;
const MAX_APP_ENTRIES = 200;
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * Account data API for connected apps (`Authorization: Bearer`, never cookies).
 * `data` lets an app keep its own entries; `data.shared` lets it read what other apps chose to share.
 */
export async function dataEndpoint(request: Request, path: string): Promise<Response | null> {
  if (!path.startsWith("/api/v1/")) return null;
  let grant: AccessGrant;
  try {
    grant = await authenticateAccessToken(request);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return json({ error: "invalid_token", message: error.message }, 401, { "WWW-Authenticate": 'Bearer error="invalid_token"', "Access-Control-Allow-Origin": "*" });
  }
  const headers = corsHeaders(request.headers.get("origin"), grant.client);
  try {
    const response = await route(request, path, grant, headers);
    if (response) return response;
    throw new HttpError(404, "No se encontró esta ruta.", "not_found");
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return json({ error: error.code ?? "invalid_request", message: error.message }, error.status, headers);
  }
}

async function route(request: Request, path: string, grant: AccessGrant, headers: Headers): Promise<Response | null> {
  const method = request.method.toUpperCase();
  const rate = await consumeRateLimit(request, "data-api", `${grant.client._id}\0${grant.user._id}`, 300, 60_000, { perIp: false });
  if (!rate.allowed) {
    headers.set("Retry-After", String(rate.retryAfterSeconds));
    throw new HttpError(429, "Demasiadas peticiones. Espera un momento.", "rate_limited");
  }
  if (path === "/api/v1/shared" && method === "GET") return listShared(request, grant, headers);
  if (path === "/api/v1/data" && method === "GET") return listOwn(grant, headers);

  const match = path.match(/^\/api\/v1\/data\/([^/]+)$/);
  if (!match) return null;
  requireScope(grant, "data");
  let key = "";
  try { key = decodeURIComponent(match[1]); } catch { /* rejected below */ }
  if (!KEY_PATTERN.test(key)) throw new HttpError(400, "La clave solo admite letras, números, punto, guion, dos puntos y guion bajo.");
  if (method === "GET") return readEntry(grant, key, headers);
  if (method === "PUT") return writeEntry(request, grant, key, headers);
  if (method === "DELETE") {
    const { collections } = await getStore();
    await collections.accountData.deleteOne({ _id: entryId(grant, key) });
    return empty(204, headers);
  }
  return null;
}

function requireScope(grant: AccessGrant, scope: string) {
  if (!grant.scopes.includes(scope)) throw new HttpError(403, `Falta el permiso «${scope}».`, "insufficient_scope");
}

function entryId(grant: AccessGrant, key: string) {
  return sha256(`account-data\0${grant.user._id}\0${grant.client._id}\0${key}`);
}

export function entryValue(entry: AccountDataEntry): unknown {
  return JSON.parse(decryptData(entry.valueEncrypted, entry._id));
}

function entryView(entry: AccountDataEntry) {
  return {
    key: entry.key, label: entry.label, value: entryValue(entry), visibility: entry.visibility,
    version: entry.version, updated_at: entry.updatedAt,
  };
}

async function listOwn(grant: AccessGrant, headers: Headers) {
  requireScope(grant, "data");
  const { collections } = await getStore();
  const entries = await collections.accountData.find({ userId: grant.user._id, clientId: grant.client._id }).sort({ key: 1 }).toArray();
  return json({ entries: entries.map(entryView) }, 200, headers);
}

async function readEntry(grant: AccessGrant, key: string, headers: Headers) {
  const { collections } = await getStore();
  const entry = await collections.accountData.findOne({ _id: entryId(grant, key) });
  if (!entry) throw new HttpError(404, "No hay datos guardados con esa clave.", "not_found");
  return json(entryView(entry), 200, headers);
}

async function writeEntry(request: Request, grant: AccessGrant, key: string, headers: Headers) {
  const input = await readJson(request);
  if (input.value === undefined) throw new HttpError(400, "Falta el valor que quieres guardar.");
  const visibility = input.visibility ?? "private";
  if (visibility !== "private" && visibility !== "shared") throw new HttpError(400, "La visibilidad debe ser «private» o «shared».");
  if (input.label != null && (typeof input.label !== "string" || input.label.length > 80)) throw new HttpError(400, "La etiqueta debe tener 80 caracteres o menos.");
  const serialized = JSON.stringify(input.value);
  const bytes = Buffer.byteLength(serialized, "utf8");
  if (bytes > MAX_VALUE_BYTES) throw new HttpError(413, "Cada valor puede ocupar 64 KB como máximo.", "value_too_large");

  const { collections } = await getStore();
  const _id = entryId(grant, key);
  const [current, usage] = await Promise.all([
    collections.accountData.findOne({ _id }),
    collections.accountData.aggregate<{ bytes: number; entries: number }>([
      { $match: { userId: grant.user._id, clientId: grant.client._id, _id: { $ne: _id } } },
      { $group: { _id: null, bytes: { $sum: "$bytes" }, entries: { $sum: 1 } } },
    ]).next(),
  ]);
  if ((usage?.bytes ?? 0) + bytes > MAX_APP_BYTES || (usage?.entries ?? 0) + 1 > MAX_APP_ENTRIES) {
    throw new HttpError(413, "La aplicación ha llenado su espacio para esta cuenta.", "quota_exceeded");
  }
  const conflict = () => new HttpError(409, "Los datos cambiaron desde la última lectura.", "version_conflict");
  const expected = input.if_version;
  if (expected != null && expected !== (current?.version ?? 0)) throw conflict();

  const now = new Date();
  const entry = await collections.accountData.findOneAndUpdate(
    { _id, ...(expected != null && current ? { version: current.version } : {}) },
    {
      $set: {
        userId: grant.user._id, clientId: grant.client._id, key, label: typeof input.label === "string" ? input.label.trim() : "",
        valueEncrypted: encryptData(serialized, _id), bytes, visibility, updatedAt: now,
      },
      $setOnInsert: { createdAt: now, blockedByUser: false },
      $inc: { version: 1 },
    },
    { upsert: expected == null || !current, returnDocument: "after" },
  );
  if (!entry) throw conflict();
  return json(entryView(entry), current ? 200 : 201, headers);
}

async function listShared(request: Request, grant: AccessGrant, headers: Headers) {
  requireScope(grant, "data.shared");
  const params = new URL(request.url).searchParams;
  const { collections } = await getStore();
  const clientId = params.get("client_id");
  const key = params.get("key");
  const source = clientId ? await collections.clients.findOne({ clientId, disabled: { $ne: true } }) : null;
  if (clientId && !source) return json({ entries: [] }, 200, headers);
  const entries = await collections.accountData.find({
    userId: grant.user._id, visibility: "shared", blockedByUser: { $ne: true },
    clientId: source ? source._id : { $ne: grant.client._id },
    ...(key ? { key } : {}),
  }).sort({ updatedAt: -1 }).limit(100).toArray();
  const clients = source ? [source] : await collections.clients.find(
    { _id: { $in: [...new Set(entries.map((entry) => entry.clientId))] }, disabled: { $ne: true } },
  ).toArray();
  const byId = new Map(clients.map((client) => [client._id, client]));
  return json({ entries: entries.flatMap((entry) => {
    const client = byId.get(entry.clientId);
    return client ? [{
      source: { client_id: client.clientId, name: client.clientName },
      key: entry.key, label: entry.label, value: entryValue(entry), updated_at: entry.updatedAt,
    }] : [];
  }) }, 200, headers);
}
