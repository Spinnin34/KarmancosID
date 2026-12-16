import { authorizationPath, isAuthorizationRequestCurrent } from "./auth-flow";
import { json } from "./http";
import { logAudit } from "./operations";
import { addSessionCookies, needsSecondFactor, rotateSession, type SessionContext } from "./session";
import type { AuthenticationMethod, IdentityUser } from "./types";

/** Where the person goes once the session is complete: back to the app that asked, or to their own space. */
export function destinationFor(context: SessionContext, user: IdentityUser): string {
  if (isAuthorizationRequestCurrent(context.session.requestedAuthorization)) {
    return authorizationPath(context.session.requestedAuthorization);
  }
  return user.role === "ADMIN" ? "/admin" : "/cuenta";
}

export function keepAuthorization(context: SessionContext, keep: boolean) {
  const pending = context.session.requestedAuthorization;
  if (!keep || !isAuthorizationRequestCurrent(pending)) delete context.session.requestedAuthorization;
}

/** Opens a new session after a verified credential. Accounts with a second factor stay locked until it is verified. */
export async function completeSignIn(
  request: Request,
  context: SessionContext,
  user: IdentityUser,
  options: { methods: AuthenticationMethod[]; secondFactorVerified?: boolean; status?: number; audit?: string; extra?: Record<string, unknown> },
): Promise<Response> {
  const verifiedAt = options.secondFactorVerified ? new Date() : undefined;
  const next = await rotateSession(request, context, user, { mfaVerifiedAt: verifiedAt, methods: options.methods });
  const headers = new Headers();
  addSessionCookies(headers, next);

  if (needsSecondFactor(user) && !verifiedAt) {
    return user.mfaEnabledAt && user.mfaTotpSecretEncrypted
      ? json({ requiresMfa: true }, 200, headers)
      : json({ requiresMfaSetup: true, next: "/configurar-2fa" }, 200, headers);
  }

  await logAudit(user.email, options.audit ?? "account.signed_in", user.email, request);
  return json({ ...options.extra, next: destinationFor(next, user) }, options.status ?? 200, headers);
}
