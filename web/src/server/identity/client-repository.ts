import { randomUUID } from "node:crypto";
import type { Sharp } from "sharp";
import { bcryptCompare, bcryptHash } from "./bcrypt-queue";
import { decryptClientSecret, encryptClientSecret } from "./client-secret";
import { preserved, reference, subjectSector } from "./continuity";
import { binaryBuffer, getStore } from "./storage";
import { consumeRateLimit, refundRateLimit } from "./operations";
import { normalizeEmail, randomToken, secureEqual, sha256 } from "./security";
import { HttpError, type OAuthClient } from "./types";

export async function removeGrantsForClient(clientId: string) {
  const { collections } = await getStore();
  await Promise.all([
    collections.authorizations.deleteMany({ $or: [{ clientId }, { registeredClientId: clientId }] }),
    collections.consents.deleteMany({ $or: [{ registeredClientId: clientId }, { _id: clientId }] }),
    collections.accountData.deleteMany({ clientId }),
  ]);
}

export async function invalidateClientAuthorizations(clientId: string) {
  const { collections } = await getStore();
  await collections.authorizations.deleteMany({ $or: [{ clientId }, { registeredClientId: clientId }] });
}

export async function removeGrantForClientAndPrincipal(clientId: string, email: string) {
  const { collections } = await getStore();
  const normalized = normalizeEmail(email);
  await Promise.all([
    collections.authorizations.deleteMany({
      $or: [
        { clientId, principalName: normalized },
        { registeredClientId: clientId, principalName: normalized },
      ],
    }),
    collections.consents.deleteMany({ registeredClientId: clientId, principalName: normalized }),
  ]);
}

export function consentId(clientId: string, principalName: string) {
  return sha256(`${clientId}\0${normalizeEmail(principalName)}`);
}

export async function getClientByClientId(clientId: string) {
  const { collections } = await getStore();
  return collections.clients.findOne({ clientId, disabled: { $ne: true } });
}

export interface ClientInput {
  name: string;
  clientType: "public" | "confidential";
  redirectUris: string[];
  allowedOrigins: string[];
  postLogoutRedirectUris: string[];
  backchannelLogoutUri?: string;
  scopes: string[];
  homepageUrl?: string;
  privacyPolicyUrl?: string;
  termsUrl?: string;
  description?: string;
  ownerId?: string;
}

/** Null when the stored secret predates encryption and only its hash exists. */
export async function readClientSecret(client: OAuthClient): Promise<string | null> {
  const encrypted = client.clientSecretEncrypted;
  if (!encrypted) return null;
  return await preserved(reference("client", client._id, encrypted)) ?? decryptClientSecret(encrypted);
}

export async function newClientSecret() {
  const secret = randomToken(32);
  return { secret, fields: { clientSecret: await bcryptHash(secret, 12), clientSecretEncrypted: encryptClientSecret(secret) } };
}

export async function createClient(input: ClientInput): Promise<{ client: OAuthClient; secret: string | null }> {
  const credentials = input.clientType === "confidential" ? await newClientSecret() : null;
  const { name, clientType: _type, ...settings } = input;
  const client: OAuthClient = {
    _id: randomUUID(), clientId: `kmc_${randomToken(18)}`, clientName: name,
    ...credentials?.fields,
    clientAuthenticationMethods: credentials ? ["client_secret_basic"] : ["none"],
    authorizationGrantTypes: ["authorization_code", "refresh_token"],
    ...Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)) as Omit<ClientInput, "name" | "clientType">,
    requireProofKey: true, requireAuthorizationConsent: true,
    accessTokenTimeToLive: "PT1H", refreshTokenTimeToLive: credentials ? "never" : "P90D", reuseRefreshTokens: false,
    accessTokenFormat: "self-contained", clientIdIssuedAt: new Date(),
  };
  client.sectorIdentifier = subjectSector(client);
  const { collections } = await getStore();
  await collections.clients.insertOne(client);
  return { client, secret: credentials?.secret ?? null };
}

/**
 * A client id is public, so anyone can make this run. The stored copy answers at no cost; bcrypt is only for older
 * clients that have nothing but the hash, and for a copy that can no longer be opened.
 */
export async function compareClientSecret(request: Request, client: OAuthClient, supplied: string) {
  if (!client.clientSecret) return false;
  const stored = await readClientSecret(client).catch(() => null);
  if (stored) return secureEqual(sha256(stored), sha256(supplied));

  // Per address: a limit shared by the whole client would let a stranger lock the real app out.
  const rate = await consumeRateLimit(request, "client-secret", client._id, 30, 60_000);
  if (!rate.allowed) throw new HttpError(429, "Demasiados intentos. Espera un poco antes de volver a probar.");
  const matches = await bcryptCompare(supplied, client.clientSecret);
  if (matches) await refundRateLimit(request, "client-secret", client._id);
  return matches;
}

/** Served from this site, never from the app's own servers: opening a consent screen tells the app nothing. */
export function clientLogoUrl(client: Pick<OAuthClient, "clientId" | "logoContentType" | "logoUpdatedAt">): string | null {
  if (!client.logoContentType || !client.logoUpdatedAt) return null;
  const version = new Date(client.logoUpdatedAt).getTime();
  return `/api/public/clients/${encodeURIComponent(client.clientId)}/logo?v=${version}`;
}

export const LOGO_TYPE = "image/png";

/** Kept square and transparent, so it sits in the same tile as the letter it replaces. */
export function drawLogo(image: Sharp, options: { enlarge?: boolean } = {}): Promise<Buffer> {
  return image
    .resize({ width: 256, height: 256, fit: "contain", withoutEnlargement: !options.enlarge, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

export const rawClientLogo = (client: OAuthClient): Buffer | null => binaryBuffer(client.logo);
