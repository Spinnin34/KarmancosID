import {
  browserSupportsWebAuthn, browserSupportsWebAuthnAutofill, startAuthentication, startRegistration,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { identityApi } from "./identity-api";

export interface SignInResult { next?: string; requiresMfa?: boolean; requiresMfaSetup?: boolean }
export interface PasskeySummary { id: string; name: string; synced: boolean; createdAt: string; lastUsedAt: string | null }

export const passkeysSupported = () => browserSupportsWebAuthn();
export const passkeyAutofillSupported = () => browserSupportsWebAuthnAutofill();

/** True when the person closed the system dialog or another ceremony replaced it: nothing to report. */
export function wasDismissed(cause: unknown): boolean {
  if (!(cause instanceof Error)) return false;
  return cause.name === "NotAllowedError" || cause.name === "AbortError" || ("code" in cause && cause.code === "ERROR_CEREMONY_ABORTED");
}

export async function signInWithPasskey(continueAuthorization: boolean, autofill = false): Promise<SignInResult> {
  const optionsJSON = await identityApi<PublicKeyCredentialRequestOptionsJSON>("/api/auth/passkey/options", { method: "POST" });
  const response = await startAuthentication({ optionsJSON, useBrowserAutofill: autofill });
  return identityApi<SignInResult>("/api/auth/passkey/verify", { method: "POST", body: { response, continueAuthorization } });
}

export async function confirmWithPasskey(): Promise<void> {
  const optionsJSON = await identityApi<PublicKeyCredentialRequestOptionsJSON>("/api/auth/reauthenticate/passkey/options", { method: "POST" });
  const response = await startAuthentication({ optionsJSON });
  await identityApi("/api/auth/reauthenticate/passkey", { method: "POST", body: { response } });
}

export async function createPasskey(): Promise<PasskeySummary> {
  const optionsJSON = await identityApi<PublicKeyCredentialCreationOptionsJSON>("/api/account/passkeys/options", { method: "POST" });
  try {
    const response = await startRegistration({ optionsJSON });
    return await identityApi<PasskeySummary>("/api/account/passkeys", { method: "POST", body: { response } });
  } catch (cause) {
    if (cause instanceof Error && cause.name === "InvalidStateError") throw new Error("Este dispositivo ya tiene una llave para tu cuenta.", { cause });
    throw cause;
  }
}
