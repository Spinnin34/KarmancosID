export interface AdminUser {
  id: string; email: string; username: string; firstName: string; lastName: string; secondLastName: string; displayName: string;
  role: "USER" | "ADMIN"; active: boolean; mfaEnabled: boolean; createdAt: string; picture: string | null;
}
export interface AdminClient {
  id: string; clientId: string; name: string; clientType: "public" | "confidential"; redirectUris: string[]; allowedOrigins: string[];
  postLogoutRedirectUris: string[]; backchannelLogoutUri: string; scopes: string[]; secretAvailable: boolean; disabled: boolean;
  homepageUrl: string; privacyPolicyUrl: string; termsUrl: string; description: string; logo: string | null; createdAt: string;
}
export interface AdminApplication {
  id: string; name: string; contactEmail: string; description: string; clientType: "public" | "confidential"; redirectUris: string[];
  postLogoutRedirectUris: string[]; backchannelLogoutUri: string; scopes: string[]; status: "PENDING" | "APPROVED" | "REJECTED"; submittedAt: string;
}
export interface Overview { accounts: number; clients: number; activeSessions: number; pendingApplications: number; passkeyAccounts: number; secondFactorAccounts: number }
export interface AuditEvent { id: string; actor: string; action: string; subject: string; device: string; occurredAt: string }
