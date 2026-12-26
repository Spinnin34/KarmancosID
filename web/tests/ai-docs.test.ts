import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { aiGuide, aiIndex } from "../src/lib/ai-docs";
import { SUPPORTED_SCOPES } from "../src/server/identity/scopes";

const issuer = "https://id.example.test";
const guide = aiGuide(issuer);

test("the guide for AI models covers every permission, claim and public endpoint", async () => {
  for (const scope of SUPPORTED_SCOPES) assert.ok(guide.includes(`| \`${scope}\` |`), scope);
  const source = await readFile(new URL("../src/pages/.well-known/openid-configuration.ts", import.meta.url), "utf8");
  const paths = [...source.matchAll(/(?:_endpoint|jwks_uri): `\$\{issuer\}([^`]+)`/g)].map((match) => match[1]!);
  const claims = source.split("claims_supported: [")[1]!.match(/"[a-z_]+"/g)!.map((claim) => claim.slice(1, -1));
  assert.ok(paths.length >= 7 && claims.length > 15);
  for (const path of paths) assert.ok(guide.includes(`${issuer}${path}`), path);
  for (const claim of claims) assert.ok(guide.includes(`\`${claim}`), claim);
});

test("the guide names every method and error of the SDK, and its examples have no stray escapes", async () => {
  const sdk = await readFile(new URL("../../sdk/index.js", import.meta.url), "utf8");
  const methods = sdk.match(/return Object\.freeze\(\{\s+(signIn,[^:]+?),\s+userInfo:/)?.[1]?.split(/,\s*/) ?? [];
  assert.ok(methods.length > 8);
  for (const method of [...methods, "userInfo"]) assert.ok(guide.includes(method === "data" ? "`data.get" : `\`${method}(`), method);
  for (const [, code] of sdk.matchAll(/new KarmancosIDError\("(\w+)"/g)) assert.ok(guide.includes(`\`${code}\``), code);
  for (const text of [guide, aiIndex(issuer)]) {
    assert.ok(!/undefined\/|\[object|\\`/.test(text));
    assert.equal((text.match(/^```/gm)?.length ?? 0) % 2, 0);
  }
});
