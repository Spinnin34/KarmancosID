export interface AccountDetails {
  phone?: string; birthdate?: string; website?: string; locale?: string; bio?: string;
  address?: { street?: string; locality?: string; region?: string; postalCode?: string; country?: string };
}
export interface Account {
  id: string; email: string; username: string; displayName: string; firstName: string; lastName: string; secondLastName: string;
  role: "USER" | "ADMIN"; picture: string | null; mfaEnabled: boolean; createdAt: string; details: AccountDetails;
}
export interface SecuritySummary {
  passkeys: number; sessions: number; mfaEnabled: boolean; mfaRequired: boolean; recoveryCodesLeft: number; passwordChangedAt: string;
  alerts: { id: string; device: string; occurredAt: string }[];
}
export interface ConnectedApp {
  id: string; name: string; domain: string; url: string; logo: string | null; connectedAt: string | null; lastUsedAt: string | null; scopes: string[]; declined: string[];
}
export interface AccountEvent { id: string; action: string; subject: string; device: string; newDevice: boolean; occurredAt: string }
