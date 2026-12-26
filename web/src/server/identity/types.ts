import type { Binary } from "mongodb";

export type IdentityRole = "USER" | "ADMIN";

export interface IdentityUser {
  _id: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  secondLastName: string;
  displayName: string;
  profilePicture?: Buffer | Uint8Array | Binary | null;
  profilePictureContentType?: string | null;
  profilePictureUpdatedAt?: Date | string | null;
  passwordHash: string;
  role: IdentityRole;
  active: boolean;
  emailVerified: boolean;
  createdAt: Date | string;
  mfaTotpSecretEncrypted?: string;
  mfaEnabledAt?: Date;
  mfaRecoveryCodeHashes?: string[];
  mfaLastUsedStep?: number;
  passwordChangedAt?: Date;
  details?: AccountDetails;
}

/** Optional data the person keeps in the account. Apps only read it through its own scope. */
export interface AccountDetails {
  phone?: string;
  birthdate?: string;
  website?: string;
  bio?: string;
  locale?: string;
  address?: {
    street?: string;
    locality?: string;
    region?: string;
    postalCode?: string;
    country?: string;
  };
}

export interface IdentityPasskey {
  _id: string;
  userId: string;
  publicKey: Binary | Uint8Array;
  counter: number;
  transports: string[];
  deviceType: string;
  backedUp: boolean;
  aaguid: string;
  name: string;
  createdAt: Date;
  lastUsedAt?: Date;
}

export interface AccountDataEntry {
  _id: string;
  userId: string;
  /** Internal record id of the client that owns the entry. */
  clientId: string;
  key: string;
  label: string;
  valueEncrypted: string;
  bytes: number;
  visibility: "private" | "shared";
  /** The person can stop an app from sharing an entry, whatever the app asked for. */
  blockedByUser: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export type AuthenticationMethod = "pwd" | "otp" | "rcv" | "hwk" | "user" | "mfa";

export interface IdentitySession {
  /** SHA-256 of the cookie value, so a database read cannot be replayed as a session. */
  _id: string;
  version?: 2;
  userId: string | null;
  email: string | null;
  csrfToken: string;
  createdAt: Date;
  lastAccessedAt: Date;
  expiresAt?: Date;
  userAgent?: string;
  requestedAuthorization?: AuthorizationRequest;
  mfaVerifiedAt?: Date;
  authenticatedAt?: Date;
  authenticationMethods?: AuthenticationMethod[];
  webauthnChallenge?: { value: string; purpose: "register" | "sign-in" | "reauthenticate"; expiresAt: Date };
  pendingMfaSecretEncrypted?: string;
  pendingMfaSecretExpiresAt?: Date;
  /**
   * The `sid` apps receive. It survives signing in again on the same device, unlike the cookie. Sessions opened before
   * it existed have none, and closing one of those still closes every app of the person.
   */
  publicId?: string;
  /** Apps entered from this session (`OAuthClient._id`), so signing out only tells those. */
  connectedClients?: string[];
}

export interface AuthorizationRequest {
  clientId: string;
  redirectUri: string;
  responseType: "code";
  scopes: string[];
  state: string;
  nonce?: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  createdAt: number;
  display?: "page" | "popup";
  maxAge?: number;
  loginHint?: string;
  /** The app asked for a fresh sign-in, so the current session cannot be reused. */
  forceLogin?: boolean;
  forceConsent?: boolean;
}

export interface OAuthClient {
  _id: string;
  clientId: string;
  clientSecret?: string;
  clientSecretEncrypted?: string;
  clientName: string;
  clientAuthenticationMethods: string[];
  authorizationGrantTypes: string[];
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  backchannelLogoutUri?: string;
  allowedOrigins: string[];
  scopes: string[];
  requireProofKey: boolean;
  requireAuthorizationConsent: boolean;
  accessTokenTimeToLive: string;
  refreshTokenTimeToLive: string;
  reuseRefreshTokens: boolean;
  accessTokenFormat: string;
  clientIdIssuedAt?: Date;
  disabled?: boolean;
  /** Fixed input of the pairwise `sub`. Never recalculate it: apps key their user data on that value. */
  sectorIdentifier?: string;
  homepageUrl?: string;
  privacyPolicyUrl?: string;
  termsUrl?: string;
  description?: string;
  /** The app's mark, held here rather than fetched from the app: a reviewed logo cannot be swapped later. */
  logo?: Buffer | Uint8Array | Binary | null;
  logoContentType?: string | null;
  logoUpdatedAt?: Date | string | null;
  /** `site` is a copy of the app's favicon, `upload` was chosen by an administrator and `none` means they removed it. */
  logoSource?: "site" | "upload" | "none";
  /** Last time the site was asked for its icon, so a site without one is not asked again on every start. */
  logoCheckedAt?: Date;
  /** Account that requested the integration and can manage its credentials. */
  ownerId?: string;
}

export class HttpError extends Error {
  constructor(public readonly status: number, message: string, public readonly code?: string) {
    super(message);
    this.name = "HttpError";
  }
}
