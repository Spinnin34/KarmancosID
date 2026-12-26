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
  /** Session of this device in Karmancos ID. A logout notice with the same `sid` only affects this device. */
  sid?: string;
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
  /**
   * The session saved by a previous visit, renewed if needed, or `null` when the person has to sign in.
   * Needs `storage: "local"` or `"session"`. Call it when the page loads.
   */
  restore(): Promise<KarmancosSession | null>;
  /** Returns a session whose token works now, renewing it when it is about to expire. */
  refresh(session: KarmancosSession, options?: { force?: boolean }): Promise<KarmancosSession>;
  /** A valid access token to call your own API with. Ask for it before each call instead of keeping it. */
  getAccessToken(session: KarmancosSession): Promise<string>;
  /** Tells when the session is opened, renewed or closed, in this tab or in another. Returns a function that stops it. */
  onSessionChange(listener: (session: KarmancosSession | null) => void): () => void;
  /** Leaves this app. `everywhere` also closes the Karmancos ID session of this device. */
  signOut(session: KarmancosSession, options?: { everywhere?: boolean; returnTo?: string }): Promise<void>;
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
  /** Where the session is kept: `"memory"` (default) is lost on reload, `"session"` lasts as long as the tab, `"local"` stays. */
  storage?: "memory" | "session" | "local";
}): KarmancosIDClient;

export function completePopup(): boolean;
