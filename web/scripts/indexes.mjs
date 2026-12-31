/** Shared by the production server, which applies them on every start, and by `db:indexes`. */
const INDEXES = {
  identity_users: [
    { key: { email: 1 }, unique: true, name: "uk_identity_email" },
    { key: { username: 1 }, unique: true, name: "uk_identity_username" },
  ],
  oauth_clients: [
    { key: { clientId: 1 }, unique: true, name: "uk_oauth_client_id" },
    { key: { allowedOrigins: 1 }, name: "idx_oauth_clients_origins" },
    { key: { ownerId: 1 }, sparse: true, name: "idx_oauth_clients_owner" },
  ],
  identity_sessions: [
    { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: "ttl_identity_sessions" },
    { key: { email: 1, lastAccessedAt: -1 }, name: "idx_identity_sessions_email_recent" },
  ],
  oauth_authorizations: [
    { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: "ttl_oauth_authorizations" },
    { key: { grantId: 1 }, sparse: true, name: "idx_oauth_authorizations_grant" },
    { key: { userId: 1 }, name: "idx_oauth_authorizations_user" },
    { key: { principalName: 1 }, name: "idx_oauth_authorizations_principal" },
    { key: { registeredClientId: 1 }, name: "idx_oauth_authorizations_client" },
  ],
  auth_rate_limits: [
    { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: "ttl_auth_rate_limits" },
  ],
  audit_events: [
    { key: { occurredAt: 1 }, name: "occurredAt" },
    { key: { actorEmail: 1, occurredAt: -1 }, name: "idx_audit_actor_recent" },
  ],
  oauth_consents: [
    { key: { principalName: 1 }, name: "idx_oauth_consents_principal" },
  ],
  identity_passkeys: [
    { key: { userId: 1, createdAt: -1 }, name: "idx_identity_passkeys_user" },
  ],
  account_data: [
    { key: { userId: 1, clientId: 1, key: 1 }, unique: true, name: "uk_account_data_entry" },
  ],
  client_application_requests: [
    { key: { submittedAt: -1 }, name: "idx_applications_submitted_at" },
  ],
  oauth_revocations: [
    { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: "ttl_oauth_revocations" },
  ],
  account_recovery_tokens: [
    { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: "ttl_account_recovery_tokens" },
  ],
};

/** Creates what is missing. One collection that fails (duplicates, for example) does not leave the others without theirs. */
export async function ensureIndexes(database) {
  const names = Object.keys(INDEXES);
  const results = await Promise.allSettled(names.map((name) => database.collection(name).createIndexes(INDEXES[name])));
  return results.flatMap((result, index) => result.status === "rejected"
    // Driver messages can quote stored values such as an email, so only the kind of error leaves this function.
    ? [`${names[index]} (${result.reason?.codeName ?? result.reason?.name ?? "Error"})`] : []);
}
