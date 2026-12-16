export type KarmancosScope =
  | "openid" | "profile" | "email" | "phone" | "address" | "birthdate" | "about"
  /** Store and read this app's own entries in the account. */
  | "data"
  /** Read entries that other apps chose to share. */
  | "data.shared";

export interface KarmancosUser {
  sub: string;
  name?: string;
  preferred_username?: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
  email?: string;
  email_verified?: boolean;
  role?: "ADMIN";
  auth_time: number;
  [claim: string]: unknown;
}

export interface KarmancosSession {
  readonly user: KarmancosUser;
  readonly accessToken: string;
  readonly idToken: string;
  readonly tokenType: string;
  readonly expiresIn: number;
  /** Milliseconds since the epoch. */
  readonly expiresAt: number;
  /** Permissions the person actually granted; they can be fewer than requested. */
  readonly scopes: readonly string[];
}

export interface SignInOptions {
  mode?: "popup" | "redirect";
  prompt?: "none" | "login" | "consent" | "select_account";
  loginHint?: string;
  maxAge?: number;
  timeoutMs?: number;
}

export interface DataEntry<T = unknown> {
  key: string;
  label: string;
  value: T;
  visibility: "private" | "shared";
  version: number;
  updated_at: string;
}

export interface SharedDataEntry<T = unknown> {
  source: { client_id: string; name: string };
  key: string;
  label: string;
  value: T;
  updated_at: string;
}

export interface KarmancosIDClient {
  signIn(options?: SignInOptions): Promise<KarmancosSession>;
  completeRedirect(): Promise<KarmancosSession>;
  userInfo(session: KarmancosSession): Promise<KarmancosUser>;
  revoke(session: KarmancosSession): Promise<void>;
  /** Returns a function that removes the button. */
  renderButton(container: HTMLElement, options?: SignInOptions & {
    text?: string;
    theme?: "light" | "dark";
    onSuccess?: (session: KarmancosSession) => void;
    onError?: (error: KarmancosIDError) => void;
  }): () => void;
  readonly data: {
    list(session: KarmancosSession): Promise<DataEntry[]>;
    get<T = unknown>(session: KarmancosSession, key: string): Promise<T | undefined>;
    set<T>(session: KarmancosSession, key: string, value: T, options?: { label?: string; shared?: boolean; ifVersion?: number }): Promise<DataEntry<T>>;
    remove(session: KarmancosSession, key: string): Promise<void>;
    shared<T = unknown>(session: KarmancosSession, filter?: { clientId?: string; key?: string }): Promise<SharedDataEntry<T>[]>;
  };
}

export class KarmancosIDError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: ErrorOptions);
}

export function createKarmancosID(options: {
  issuer: string;
  clientId: string;
  redirectUri: string;
  scopes?: readonly KarmancosScope[];
}): KarmancosIDClient;

export function completePopup(): boolean;
