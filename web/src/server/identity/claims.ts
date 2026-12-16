import { pictureToken } from "./data-crypto";
import type { IdentityUser, OAuthClient } from "./types";

/** Claims that travel in the ID token as well as in UserInfo. */
export function identityClaims(user: IdentityUser, client: OAuthClient, scopes: string[], issuer: string): Record<string, unknown> {
  const claims: Record<string, unknown> = {};
  if (scopes.includes("profile")) {
    claims.name = user.displayName;
    claims.preferred_username = user.username;
    claims.given_name = user.firstName;
    claims.family_name = [user.lastName, user.secondLastName].filter(Boolean).join(" ");
    if (user.role === "ADMIN") claims.role = "ADMIN";
    if (user.profilePictureContentType && user.profilePictureUpdatedAt) {
      const version = new Date(user.profilePictureUpdatedAt).getTime();
      claims.picture = `${issuer}/api/public/pictures/${pictureToken(user._id, client.clientId)}?v=${version}`;
    }
  }
  if (scopes.includes("email")) {
    claims.email = user.email;
    claims.email_verified = Boolean(user.emailVerified);
  }
  return claims;
}

/** Optional account details are only served by UserInfo, never embedded in a token that apps may store. */
export function detailClaims(user: IdentityUser, scopes: string[]): Record<string, unknown> {
  const details = user.details ?? {};
  const claims: Record<string, unknown> = {};
  if (scopes.includes("phone") && details.phone) {
    claims.phone_number = details.phone;
    claims.phone_number_verified = false;
  }
  if (scopes.includes("birthdate") && details.birthdate) claims.birthdate = details.birthdate;
  if (scopes.includes("about")) {
    if (details.website) claims.website = details.website;
    if (details.bio) claims.bio = details.bio;
    if (details.locale) claims.locale = details.locale;
  }
  if (scopes.includes("address") && details.address && Object.values(details.address).some(Boolean)) {
    const { street, locality, region, postalCode, country } = details.address;
    claims.address = {
      formatted: [street, [postalCode, locality].filter(Boolean).join(" "), region, country].filter(Boolean).join("\n"),
      ...(street ? { street_address: street } : {}),
      ...(locality ? { locality } : {}),
      ...(region ? { region } : {}),
      ...(postalCode ? { postal_code: postalCode } : {}),
      ...(country ? { country } : {}),
    };
  }
  return claims;
}
