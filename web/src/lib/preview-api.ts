interface PreviewRequestInit {
  method?: string;
  body?: BodyInit | Record<string, unknown> | null;
}

/** A made-up mark for the demo app, so the permission screen shows what a real logo looks like. */
const demoLogo = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#2f5de0"/>'
  + '<path d="M32 16 18 48h7l3-8h8l3 8h7L32 16Zm-2 18 2-6 2 6h-4Z" fill="#fff"/></svg>',
)}`;

export class PreviewApiError extends Error {
  constructor(message: string, public readonly status = 400, public readonly code = "") {
    super(message);
    this.name = "PreviewApiError";
  }
}

type PreviewClient = {
  id: string;
  clientId: string;
  name: string;
  clientType: "public" | "confidential";
  redirectUris: string[];
  allowedOrigins: string[];
  postLogoutRedirectUris: string[];
  backchannelLogoutUri: string;
  secretAvailable: boolean;
  scopes: string[];
  disabled: boolean;
  homepageUrl: string;
  privacyPolicyUrl: string;
  termsUrl: string;
  description: string;
  logo: string | null;
  createdAt: string;
};

type PreviewApplication = {
  id: string;
  name: string;
  contactEmail: string;
  description: string;
  clientType: "public" | "confidential";
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  backchannelLogoutUri: string;
  scopes: string[];
  status: "PENDING" | "APPROVED" | "REJECTED";
  submittedAt: string;
  reviewedAt: string | null;
};

const now = new Date("2026-10-31T16:40:00.000Z").toISOString();
const yesterday = new Date("2026-10-30T10:15:00.000Z").toISOString();

const demoUser = {
  id: "preview-admin",
  email: "lucia@karmancos.test",
  emailVerified: false,
  username: "lucia.martin",
  displayName: "Lucía Martín",
  role: "ADMIN",
  firstName: "Lucía",
  lastName: "Martín",
  secondLastName: "Soler",
  picture: null,
  mfaEnabled: true,
  createdAt: yesterday,
  details: { phone: "+34600000000", locale: "es", bio: "Diseño y fotografía.", address: { locality: "Valencia", country: "España" } },
};

let clients: PreviewClient[] = [
  {
    id: "site-atlas",
    clientId: "kmc_atlas_web_preview",
    name: "Atlas Workspace",
    clientType: "public",
    redirectUris: ["https://atlas.example.test/auth/callback"],
    allowedOrigins: ["https://atlas.example.test"],
    postLogoutRedirectUris: ["https://atlas.example.test/"],
    backchannelLogoutUri: "",
    secretAvailable: false,
    scopes: ["openid", "profile", "email"],
    disabled: false, homepageUrl: "", privacyPolicyUrl: "", termsUrl: "", description: "",
    logo: demoLogo,
    createdAt: yesterday,
  },
  {
    id: "site-console",
    clientId: "kmc_console_preview",
    name: "Karmancos Console",
    clientType: "confidential",
    redirectUris: ["https://console.example.test/oidc/callback"],
    allowedOrigins: [],
    postLogoutRedirectUris: [],
    backchannelLogoutUri: "",
    secretAvailable: true,
    scopes: ["openid", "profile"],
    disabled: false, homepageUrl: "", privacyPolicyUrl: "", termsUrl: "", description: "", logo: null,
    createdAt: now,
  },
];

let applications: PreviewApplication[] = [
  {
    id: "application-northstar",
    name: "Northstar Studio",
    contactEmail: "dev@northstar.example.test",
    description: "Herramienta colaborativa para organizar proyectos creativos.",
    clientType: "public",
    redirectUris: ["https://northstar.example.test/auth/callback"],
    postLogoutRedirectUris: ["https://northstar.example.test/"],
    backchannelLogoutUri: "", scopes: ["openid", "profile", "email"],
    status: "PENDING",
    submittedAt: now,
    reviewedAt: null,
  },
  {
    id: "application-atelier",
    name: "Atelier Archive",
    contactEmail: "engineering@atelier.example.test",
    description: "Archivo privado de referencias y documentos de equipo.",
    clientType: "confidential",
    redirectUris: ["https://atelier.example.test/identity/return"],
    postLogoutRedirectUris: [],
    backchannelLogoutUri: "", scopes: ["openid", "profile", "data"],
    status: "APPROVED",
    submittedAt: yesterday,
    reviewedAt: now,
  },
];

let users = [
  {
    id: "preview-admin",
    displayName: "Lucía Martín Soler",
    firstName: "Lucía", lastName: "Martín", secondLastName: "Soler",
    username: "lucia.martin",
    email: "lucia@karmancos.test",
    emailVerified: false,
    role: "ADMIN",
    active: true,
    picture: null,
    mfaEnabled: false,
    createdAt: yesterday,
  },
  {
    id: "preview-user",
    displayName: "Daniel Costa Ruiz",
    firstName: "Daniel", lastName: "Costa", secondLastName: "Ruiz",
    username: "daniel.costa",
    email: "daniel@karmancos.test",
    emailVerified: true,
    role: "USER",
    active: true,
    picture: null,
    mfaEnabled: false,
    createdAt: now,
  },
  {
    id: "preview-blocked",
    displayName: "Inés Vidal Serra",
    firstName: "Inés", lastName: "Vidal", secondLastName: "Serra",
    username: "ines.vidal",
    email: "ines@karmancos.test",
    emailVerified: false,
    role: "USER",
    active: false,
    picture: null,
    mfaEnabled: false,
    createdAt: yesterday,
  },
];

let accountSessions = [
  { reference: "preview-session-current", current: true, device: "Chrome en Windows", createdAt: now, lastAccessedAt: now },
  { reference: "preview-session-laptop", current: false, device: "Safari en iPhone", createdAt: yesterday, lastAccessedAt: now },
];

let adminSessions = [
  { reference: "preview-session-current", email: "lucia@karmancos.test", device: "Chrome en Windows", createdAt: now, lastAccessedAt: now },
  { reference: "preview-session-daniel", email: "daniel@karmancos.test", device: "Firefox en Linux", createdAt: yesterday, lastAccessedAt: now },
];

let alerts = [{ id: "preview-alert", device: "Firefox en Linux", occurredAt: yesterday }];

const accountActivity = [
  { id: "own-1", action: "account.signed_in", subject: "", device: "Chrome en Windows", newDevice: false, occurredAt: now },
  { id: "own-2", action: "consent.granted", subject: "Atlas Workspace", device: "Chrome en Windows", newDevice: false, occurredAt: now },
  { id: "own-3", action: "account.signed_in", subject: "", device: "Firefox en Linux", newDevice: true, occurredAt: yesterday },
  { id: "own-4", action: "account.details_changed", subject: "", device: "Safari en iPhone", newDevice: false, occurredAt: yesterday },
  { id: "own-5", action: "account.mfa_enabled", subject: "", device: "Safari en iPhone", newDevice: false, occurredAt: yesterday },
];

let connectedApps = [
  { id: "connected-atlas", name: "Atlas Workspace", domain: "atlas.example.test", url: "https://atlas.example.test", logo: demoLogo as string | null, connectedAt: yesterday, lastUsedAt: now as string | null, scopes: ["openid", "profile", "email", "data"], declined: ["phone"] },
  { id: "connected-atelier", name: "Atelier Archive", domain: "atelier.example.test", url: "", logo: null, connectedAt: now, lastUsedAt: null, scopes: ["openid"], declined: [] as string[] },
];

const activity = [
  { id: "activity-one", actor: "lucia@karmancos.test", device: "Chrome en Windows", action: "client.created", subject: "Atlas Workspace", occurredAt: now },
  { id: "activity-two", actor: "daniel@karmancos.test", device: "Chrome en Windows", action: "account.signed_in", subject: "Karmancos ID", occurredAt: yesterday },
  { id: "activity-three", actor: "lucia@karmancos.test", device: "Chrome en Windows", action: "account.profile_changed", subject: "", occurredAt: yesterday },
];

let passkeys = [
  { id: "preview-passkey", name: "Portátil", synced: true, createdAt: yesterday, lastUsedAt: now as string | null },
];

let storedData = [
  { id: "preview-data-theme", app: "Atlas Workspace", key: "preferences", label: "Preferencias", value: { theme: "dark", columns: 3 } as unknown, bytes: 34, shared: false, blocked: false, updatedAt: now },
  { id: "preview-data-level", app: "Atelier Archive", key: "level", label: "Nivel", value: 12 as unknown, bytes: 2, shared: true, blocked: false, updatedAt: yesterday },
];

const integrations = [
  { id: "preview-integration", name: "Mi portafolio", status: "ACTIVE", clientId: "kmc_portfolio_preview", clientType: "confidential", redirectUris: ["https://portfolio.example.test/callback"], scopes: ["openid", "profile"], createdAt: now },
  { id: "preview-integration-pending", name: "Agenda", status: "PENDING", redirectUris: ["https://agenda.example.test/callback"], scopes: ["openid"], createdAt: now },
];

function currentPreviewState(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("preview_state") || "";
}

function isEmptyScenario(): boolean {
  return currentPreviewState() === "empty";
}

function bodyRecord(body: PreviewRequestInit["body"]): Record<string, unknown> {
  if (body && typeof body === "object" && !(body instanceof FormData) && !(body instanceof Blob) && !(body instanceof URLSearchParams) && !(body instanceof ArrayBuffer)) {
    return body as Record<string, unknown>;
  }
  if (typeof body === "string") {
    try {
      const parsed: unknown = JSON.parse(body);
      return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return {};
}

function previewClients(): PreviewClient[] {
  return isEmptyScenario() ? [] : clients;
}

function previewApplications(): PreviewApplication[] {
  return isEmptyScenario() ? [] : applications;
}

function previewUsers() {
  return isEmptyScenario() ? [] : users;
}

function previewSessions() {
  return isEmptyScenario() ? [] : adminSessions;
}

function previewActivity() {
  return isEmptyScenario() ? [] : activity;
}

export async function handlePreviewRequest(path: string, init: PreviewRequestInit = {}): Promise<unknown> {
  const requestUrl = new URL(path, window.location.origin);
  const pathname = requestUrl.pathname;
  const method = (init.method || "GET").toUpperCase();
  const body = bodyRecord(init.body);
  const state = currentPreviewState();

  if (state === "error" && method === "GET") {
    throw new PreviewApiError("Error simulado en la vista previa. Vuelve al catálogo para abrir otro estado.", 503);
  }

  if (pathname === "/api/auth/continue" && method === "GET") {
    return {
      requested: true, name: "Atlas Workspace", domain: "atlas.example.test", logo: demoLogo,
      account: state === "account" ? { displayName: demoUser.displayName, email: demoUser.email, picture: null, next: "/cuenta#home" } : null,
    };
  }
  if (pathname === "/api/auth/me" && method === "GET") return { ...demoUser };
  if (pathname === "/api/auth/login" && method === "POST") {
    if (state === "error") throw new PreviewApiError("No se pudo iniciar sesión en esta simulación.", 401);
    return { next: "/cuenta#profile" };
  }
  if (pathname === "/api/auth/mfa/verify" && method === "POST") return { next: "/admin#overview" };
  if (pathname === "/api/auth/register" && method === "POST") return { message: "Cuenta de ejemplo creada." };
  if (pathname === "/api/auth/recovery/complete" && method === "POST") {
    return { message: "Vista previa: la contraseña de ejemplo se ha actualizado." };
  }
  if (pathname === "/api/auth/mfa/setup" && method === "GET") {
    const secret = "JBSWY3DPEHPK3PXP";
    return {
      secret,
      uri: `otpauth://totp/Karmancos%20ID:demo%40karmancos.test?secret=${secret}&issuer=Karmancos%20ID`,
    };
  }
  if (pathname === "/api/auth/mfa/setup/verify" && method === "POST") {
    return {
      next: "/admin#overview",
      recoveryCodes: ["K4RM-8P2D", "N7QX-3L5M", "R2VW-9C6A", "T5HJ-4B8F", "Y3KD-7M2P", "C8LA-5R9W"],
    };
  }
  if ((pathname === "/api/auth/mfa/recovery-codes") && method === "POST") return { recoveryCodes: ["K4RM-8P2D", "N7QX-3L5M", "R2VW-9C6A", "T5HJ-4B8F"] };
  if (pathname === "/api/auth/logout" && method === "POST") return undefined;

  if (pathname === "/api/public/clients/demo-client" && method === "GET") {
    if (state === "long") return { name: "Karmancos Workspace para equipos de investigación y proyectos", domain: "workspace.investigacion.equipos.example.test", logo: null };
    return { name: "Atlas Workspace", domain: "atlas.example.test", logo: demoLogo };
  }
  if (pathname === "/api/public/applications" && method === "POST") {
    return { message: "Vista previa: la solicitud se ha simulado correctamente." };
  }

  if (pathname === "/api/account/security" && method === "GET") {
    return { passkeys: passkeys.length, sessions: accountSessions.length, mfaEnabled: true, mfaRequired: true, recoveryCodesLeft: 8, passwordChangedAt: yesterday, alerts: isEmptyScenario() ? [] : alerts };
  }
  if (pathname.startsWith("/api/account/alerts/") && method === "DELETE") { alerts = alerts.filter((item) => !pathname.endsWith(item.id)); return undefined; }
  if (pathname === "/api/account/activity" && method === "GET") return isEmptyScenario() ? [] : accountActivity;
  if (pathname === "/api/account/details" && method === "PUT") return { message: "Vista previa.", details: body };
  if (pathname === "/api/account/passkeys" && method === "GET") return isEmptyScenario() ? [] : passkeys;
  if (pathname.startsWith("/api/account/passkeys/") && method === "DELETE") { passkeys = passkeys.filter((item) => !pathname.endsWith(item.id)); return undefined; }
  if (pathname.startsWith("/api/account/passkeys/") && method === "PATCH") { passkeys = passkeys.map((item) => pathname.endsWith(item.id) ? { ...item, name: String(body.name) } : item); return undefined; }
  if (pathname === "/api/account/data" && method === "GET") return isEmptyScenario() ? [] : storedData;
  if (pathname.startsWith("/api/account/data/") && method === "DELETE") { storedData = storedData.filter((item) => !pathname.endsWith(item.id)); return undefined; }
  if (pathname.startsWith("/api/account/data/") && method === "PATCH") { storedData = storedData.map((item) => pathname.endsWith(item.id) ? { ...item, blocked: Boolean(body.blocked) } : item); return undefined; }
  if (pathname === "/api/account/integrations" && method === "GET") return isEmptyScenario() ? [] : integrations;
  if (pathname.startsWith("/api/account/integrations/") && method === "POST") return { secret: "preview-only-not-a-valid-secret" };
  if (pathname === "/api/account/export" && method === "POST") return { account: demoUser, storedData };

  if (pathname === "/api/account/sessions" && method === "GET") {
    return isEmptyScenario() ? [] : accountSessions;
  }
  if (pathname === "/api/account/sessions/revoke-others" && method === "POST") {
    accountSessions = accountSessions.filter((session) => session.current);
    return { message: "Vista previa: las otras sesiones se han cerrado." };
  }
  const accountSessionMatch = pathname.match(/^\/api\/account\/sessions\/([^/]+)$/);
  if (accountSessionMatch && method === "DELETE") {
    accountSessions = accountSessions.filter((session) => session.reference !== decodeURIComponent(accountSessionMatch[1]));
    return undefined;
  }
  if (pathname === "/api/account/apps" && method === "GET") {
    return isEmptyScenario() ? [] : connectedApps;
  }
  const connectedAppMatch = pathname.match(/^\/api\/account\/apps\/([^/]+)$/);
  if (connectedAppMatch && method === "PATCH") {
    const scopes = Array.isArray(body.scopes) ? body.scopes.map(String) : [];
    connectedApps = connectedApps.map((app) => app.id !== decodeURIComponent(connectedAppMatch[1]) ? app
      : { ...app, scopes: ["openid", ...scopes], declined: [...app.scopes, ...app.declined].filter((scope) => scope !== "openid" && !scopes.includes(scope)) });
    return undefined;
  }
  if (connectedAppMatch && method === "DELETE") {
    connectedApps = connectedApps.filter((app) => app.id !== decodeURIComponent(connectedAppMatch[1]));
    return undefined;
  }
  if (pathname === "/api/account/profile" && method === "PATCH") {
    return { message: "Vista previa: el perfil se ha actualizado en memoria.", user: { ...demoUser, ...body } };
  }
  if (pathname === "/api/account/password" && method === "POST") {
    return { message: "Vista previa: la contraseña se ha actualizado en memoria." };
  }
  if (pathname === "/api/account/picture" && method === "POST") {
    return { message: "Vista previa: imagen aplicada solo en esta sesión.", picture: "/images/karmancos-id-mark.png" };
  }
  if (pathname === "/api/account/picture" && method === "DELETE") {
    return { message: "Vista previa: imagen retirada.", picture: null };
  }

  if (pathname === "/api/admin/overview" && method === "GET") {
    return isEmptyScenario()
      ? { accounts: 0, clients: 0, activeSessions: 0, pendingApplications: 0, passkeyAccounts: 0, secondFactorAccounts: 0 }
      : { accounts: users.length, clients: clients.length, activeSessions: adminSessions.length, pendingApplications: applications.filter((item) => item.status === "PENDING").length, passkeyAccounts: 1, secondFactorAccounts: 2 };
  }
  if (pathname === "/api/admin/clients" && method === "GET") return previewClients();
  if (pathname === "/api/admin/clients" && method === "POST") {
    const name = String(body.name || "Servicio de ejemplo");
    const redirectUris = Array.isArray(body.redirectUris) ? body.redirectUris.map(String) : [];
    const clientType = body.clientType === "public" ? "public" : "confidential";
    const created: PreviewClient = {
      id: `preview-client-${Date.now()}`,
      clientId: "kmc_preview_only",
      name,
      clientType,
      redirectUris,
      allowedOrigins: Array.isArray(body.allowedOrigins) ? body.allowedOrigins.map(String) : [],
      postLogoutRedirectUris: Array.isArray(body.postLogoutRedirectUris) ? body.postLogoutRedirectUris.map(String) : [],
      backchannelLogoutUri: String(body.backchannelLogoutUri || ""),
      secretAvailable: clientType === "confidential",
      scopes: ["openid", "profile"],
      disabled: false, homepageUrl: "", privacyPolicyUrl: "", termsUrl: "", description: "", logo: null,
      createdAt: new Date().toISOString(),
    };
    clients = [...clients, created];
    return { id: created.id, clientId: created.clientId, clientSecret: created.secretAvailable ? "preview-only-not-a-valid-secret" : null, note: "Solo dato de ejemplo; no tiene validez." };
  }
  const adminClientSecretMatch = pathname.match(/^\/api\/admin\/clients\/([^/]+)\/secret$/);
  if (adminClientSecretMatch && method === "POST") {
    const client = clients.find((entry) => entry.id === decodeURIComponent(adminClientSecretMatch[1]));
    if (!client) throw new PreviewApiError("No se encontró ese sitio.", 404);
    if (client.clientType === "public") throw new PreviewApiError("Los clientes públicos no usan secreto.", 409);
    return { secret: "preview-only-not-a-valid-secret" };
  }
  const adminClientMatch = pathname.match(/^\/api\/admin\/clients\/([^/]+)$/);
  if (adminClientMatch && method === "PATCH") {
    const id = decodeURIComponent(adminClientMatch[1]);
    const existing = clients.find((client) => client.id === id);
    if (!existing) throw new PreviewApiError("No se encontró ese sitio.", 404);
    const clientType = body.clientType === "public" || body.clientType === "confidential"
      ? body.clientType
      : existing.clientType;
    clients = clients.map((client) => client.id === id ? {
      ...client,
      name: String(body.name || client.name),
      clientType,
      redirectUris: Array.isArray(body.redirectUris) ? body.redirectUris.map(String) : client.redirectUris,
      allowedOrigins: Array.isArray(body.allowedOrigins) ? body.allowedOrigins.map(String) : client.allowedOrigins,
      postLogoutRedirectUris: Array.isArray(body.postLogoutRedirectUris) ? body.postLogoutRedirectUris.map(String) : client.postLogoutRedirectUris,
      backchannelLogoutUri: String(body.backchannelLogoutUri || ""),
      secretAvailable: clientType === "confidential",
    } : client);
    return { message: "Vista previa: datos y tipo actualizados en memoria.", clientType, secretAvailable: clientType === "confidential" };
  }
  const clientStatusMatch = pathname.match(/^\/api\/admin\/clients\/([^/]+)\/status$/);
  if (clientStatusMatch && method === "PATCH") {
    clients = clients.map((client) => client.id === clientStatusMatch[1] ? { ...client, disabled: Boolean(body.disabled) } : client);
    return undefined;
  }
  if (adminClientMatch && method === "DELETE") {
    clients = clients.filter((client) => client.id !== decodeURIComponent(adminClientMatch[1]));
    return undefined;
  }
  if (pathname === "/api/admin/applications" && method === "GET") return previewApplications();
  const applicationMatch = pathname.match(/^\/api\/admin\/applications\/([^/]+)$/);
  if (applicationMatch && method === "PATCH") {
    const id = decodeURIComponent(applicationMatch[1]);
    applications = applications.map((application) => application.id === id
      ? { ...application, status: body.status === "REJECTED" ? "REJECTED" : "APPROVED", reviewedAt: new Date().toISOString() }
      : application);
    return applications.find((application) => application.id === id);
  }
  if (pathname === "/api/admin/users" && method === "GET") {
    const query = (requestUrl.searchParams.get("q") ?? "").toLowerCase();
    return previewUsers().filter((user) => `${user.displayName} ${user.username} ${user.email}`.toLowerCase().includes(query));
  }
  const userAccessMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/access$/);
  if (userAccessMatch && method === "PATCH") {
    const id = decodeURIComponent(userAccessMatch[1]);
    users = users.map((user) => user.id === id ? { ...user, ...body } : user);
    return users.find((user) => user.id === id);
  }
  const userProfileMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/profile$/);
  if (userProfileMatch && method === "PATCH") {
    const id = decodeURIComponent(userProfileMatch[1]);
    users = users.map((user) => user.id === id ? { ...user, ...body } : user);
    return users.find((user) => user.id === id);
  }
  const adminLogoMatch = pathname.match(/^\/api\/admin\/clients\/([^/]+)\/logo(?:\/site)?$/);
  if (adminLogoMatch && (method === "POST" || method === "DELETE")) {
    const id = decodeURIComponent(adminLogoMatch[1]);
    const logo = method === "POST" ? demoLogo : null;
    clients = clients.map((client) => client.id === id ? { ...client, logo } : client);
    return { logo };
  }
  if (pathname === "/api/admin/sessions" && method === "GET") return previewSessions();
  const adminSessionMatch = pathname.match(/^\/api\/admin\/sessions\/([^/]+)$/);
  if (adminSessionMatch && method === "DELETE") {
    adminSessions = adminSessions.filter((session) => session.reference !== decodeURIComponent(adminSessionMatch[1]));
    return undefined;
  }
  if (pathname === "/api/admin/activity" && method === "GET") return previewActivity();
  if (/^\/api\/admin\/users\/[^/]+\/password$/.test(pathname) && method === "POST") return undefined;
  const recoveryCodeMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/recovery-code$/);
  if (recoveryCodeMatch && method === "POST") {
    return { recoveryCode: "PRVW-6K2M-9T4A", expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString() };
  }

  throw new PreviewApiError(`La vista previa no tiene una respuesta simulada para ${method} ${pathname}.`, 404);
}
