import { getStore } from "./storage";
import { logAudit } from "./operations";
import { publicRequest } from "./public-request";
import { normalizeEmail, signBackchannelLogoutToken } from "./security";
import type { SessionContext } from "./session";
import type { IdentitySession, IdentityUser, OAuthClient } from "./types";

const BACKCHANNEL_TIMEOUT_MS = 3_000;

export async function logoutIdentitySession(context: SessionContext | null): Promise<void> {
  if (!context) return;
  const { user, session } = context;
  if (user && !session.publicId) {
    // Nothing links this older session to the apps it opened, so the only safe answer is to close them all.
    const { collections } = await getStore();
    const clients = await connectedClients(collections, user);
    await collections.authorizations.deleteMany({ $or: [{ userId: user._id }, { principalName: normalizeEmail(user.email) }] });
    await collections.sessions.deleteOne({ _id: session._id });
    await Promise.all(clients.map((client) => notifyClientOfLogout(user, client)));
  } else {
    await endIdentitySession(session);
  }
  if (!user) return;
  try {
    await logAudit(user.email, "account.signed_out", user.email);
  } catch {
    console.error("Could not record identity logout audit event.");
  }
}

/** Ends one session and the apps entered from it. Other devices of the same person stay signed in. */
export async function endIdentitySession(session: IdentitySession): Promise<void> {
  const { collections } = await getStore();
  await collections.sessions.deleteOne({ _id: session._id });
  if (!session.userId || !session.publicId) return;
  await collections.authorizations.deleteMany({ userId: session.userId, sessionPublicId: session.publicId });
  if (!session.connectedClients?.length) return;
  const [user, clients] = await Promise.all([
    collections.users.findOne({ _id: session.userId }, { projection: { profilePicture: 0 } }),
    collections.clients.find({ _id: { $in: session.connectedClients }, backchannelLogoutUri: { $type: "string", $ne: "" } }, { projection: { logo: 0 } }).toArray(),
  ]);
  if (user) await Promise.all(clients.map((client) => notifyClientOfLogout(user, client, session.publicId)));
}

export async function revokeIdentityAccess(user: IdentityUser): Promise<void> {
  const { collections } = await getStore();
  const principalName = normalizeEmail(user.email);
  let clients: OAuthClient[] = [];
  let clientLookupError: unknown;
  try { clients = await connectedClients(collections, user); } catch (error) { clientLookupError = error; }
  const revocations = await Promise.allSettled([
    collections.sessions.deleteMany({ $or: [{ userId: user._id }, { email: principalName }] }),
    collections.authorizations.deleteMany({ $or: [{ userId: user._id }, { principalName }] }),
    collections.consents.deleteMany({ principalName }),
  ]);
  await Promise.all(clients.map((client) => notifyClientOfLogout(user, client)));
  if (clientLookupError) throw clientLookupError;
  const failedRevocation = revocations.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failedRevocation) throw failedRevocation.reason;
}

export async function notifyClientOfUserLogout(user: IdentityUser, registeredClientId: string): Promise<void> {
  const { collections } = await getStore();
  const client = await collections.clients.findOne({
    $or: [{ _id: registeredClientId }, { clientId: registeredClientId }],
    backchannelLogoutUri: { $type: "string", $ne: "" },
  });
  if (client) await notifyClientOfLogout(user, client);
}

async function connectedClientIds(collections: Awaited<ReturnType<typeof getStore>>["collections"], user: IdentityUser) {
  const principalName = normalizeEmail(user.email);
  const [consents, authorizations] = await Promise.all([
    collections.consents.find({ principalName }).toArray(),
    collections.authorizations.find({ $or: [{ userId: user._id }, { principalName }] }).toArray(),
  ]);
  return new Set([
    ...consents.map((consent) => consent.registeredClientId).filter((id): id is string => typeof id === "string"),
    ...authorizations.map((authorization) => authorization.registeredClientId ?? authorization.clientId).filter((id): id is string => typeof id === "string"),
  ]);
}

async function connectedClients(
  collections: Awaited<ReturnType<typeof getStore>>["collections"],
  user: IdentityUser,
): Promise<OAuthClient[]> {
  const registeredClientIds = await connectedClientIds(collections, user);
  if (registeredClientIds.size === 0) return [];
  return collections.clients.find({
    $or: [{ _id: { $in: [...registeredClientIds] } }, { clientId: { $in: [...registeredClientIds] } }],
    backchannelLogoutUri: { $type: "string", $ne: "" },
  }).toArray();
}

async function notifyClientOfLogout(user: IdentityUser, client: OAuthClient, sessionPublicId?: string): Promise<void> {
  if (!client.backchannelLogoutUri) return;
  try {
    const logoutToken = await signBackchannelLogoutToken(user, client, sessionPublicId);
    const url = new URL(client.backchannelLogoutUri);
    if (url.hash) throw new Error("Invalid back-channel endpoint.");
    const { status } = await publicRequest(url, {
      method: "POST", timeoutMs: BACKCHANNEL_TIMEOUT_MS, headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: Buffer.from(new URLSearchParams({ logout_token: logoutToken }).toString()),
    });
    if (status < 200 || status >= 300) console.warn("OIDC back-channel logout was rejected by a client.", client.clientId, status);
  } catch {
    console.warn("OIDC back-channel logout delivery failed.", client.clientId);
  }
}
