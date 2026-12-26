import { getIssuer } from "../../server/identity/security";

/** RFC 9116. The date has to be near, so it is worked out on each request instead of being left to expire. */
export function GET() {
  const expires = new Date(Date.now() + 180 * 24 * 60 * 60_000).toISOString();
  return new Response(`Contact: https://github.com/Spinnin34/KarmancosID/security/policy
Expires: ${expires}
Preferred-Languages: es, en
Canonical: ${getIssuer()}/.well-known/security.txt
Policy: https://github.com/Spinnin34/KarmancosID/security/policy
`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
