import { HttpError } from "./types";

/** `openid` is always included; the rest are granted per app by an administrator and per person by consent. */
export const SUPPORTED_SCOPES = ["openid", "profile", "email", "phone", "address", "birthdate", "about", "data", "data.shared"] as const;
export const DEFAULT_CLIENT_SCOPES = ["openid", "profile", "email"];

export function validateScopes(value: unknown, fallback: string[] = DEFAULT_CLIENT_SCOPES): string[] {
  if (value == null) return [...fallback];
  if (!Array.isArray(value)) throw new HttpError(400, "Revisa los permisos del sitio.");
  const requested = new Set(["openid", ...value.map(String)]);
  for (const scope of requested) {
    if (!(SUPPORTED_SCOPES as readonly string[]).includes(scope)) throw new HttpError(400, "Uno de los permisos no existe.");
  }
  return SUPPORTED_SCOPES.filter((scope) => requested.has(scope));
}
