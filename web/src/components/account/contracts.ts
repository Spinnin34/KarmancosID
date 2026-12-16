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
}
