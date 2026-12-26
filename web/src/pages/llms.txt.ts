import { aiIndex } from "../lib/ai-docs";
import { getIssuer } from "../server/identity/security";

export const prerender = true;

export const GET = () => new Response(aiIndex(getIssuer()), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
