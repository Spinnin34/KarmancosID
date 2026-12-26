import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { isPublicAddress, publicRequest, type PublicResponse } from "../src/server/identity/public-request";
import { findSiteIcon, iconLinks } from "../src/server/identity/site-icon";

const site = new URL("https://app.example.test/");
const colour = (background: string, size = 48) => sharp({ create: { width: size, height: size, channels: 4, background } }).png().toBuffer();

/** A site made of fixed answers. Anything else is a 404, as on a real one. */
function answers(pages: Record<string, Buffer | string | { redirect: string }>) {
  const asked: string[] = [];
  const request = async (url: URL): Promise<PublicResponse> => {
    asked.push(url.href);
    const page = pages[url.href];
    if (page === undefined) return { status: 404, headers: {}, body: Buffer.from("no") };
    if (typeof page === "object" && "redirect" in page) return { status: 302, headers: { location: page.redirect }, body: Buffer.alloc(0) };
    return { status: 200, headers: {}, body: Buffer.from(page) };
  };
  return { request, asked };
}

async function centre(icon: Buffer | null) {
  assert.ok(icon);
  const { data, info } = await sharp(icon).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [256, 256]);
  return [...data.subarray((128 * 256 + 128) * 4, (128 * 256 + 128) * 4 + 4)];
}

test("the declared icons are read whatever the order and quotes, sharpest first", () => {
  const links = iconLinks(`<link href=/small.png rel="shortcut icon" sizes="16x16"><LINK REL='icon' HREF='/a.svg?x=1&amp;y=2' type="image/svg+xml">
    <link rel="stylesheet" href="/x.css"><link rel="apple-touch-icon" href="touch.png"><link rel="icon" href="http://plain.example.test/i.png">
    <link rel="icon" media="(prefers-color-scheme: dark)" href="/night.png"><link rel="mask-icon" href="/mask.svg">`, new URL("https://app.example.test/es/"));
  assert.deepEqual(links, ["https://app.example.test/a.svg?x=1&y=2", "https://app.example.test/es/touch.png", "https://app.example.test/small.png"]);
});

test("a site's icon is found through redirects and redrawn as a square PNG", async () => {
  const { request } = answers({
    "https://app.example.test/": { redirect: "https://www.example.test/home" },
    "https://www.example.test/home": '<link rel="icon" href="/broken.png" sizes="512x512"><link rel="icon" href="/good.png">',
    "https://www.example.test/broken.png": "<html>not an image</html>",
    "https://www.example.test/good.png": await colour("#ff0000"),
  });
  assert.deepEqual(await centre(await findSiteIcon([site], request)), [255, 0, 0, 255]);
});

test("a page without a declared icon falls back to favicon.ico, with PNG or bitmap inside", async () => {
  const ico = (data: Buffer, size: number) => {
    const head = Buffer.alloc(22);
    head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head[6] = size; head[7] = size;
    head.writeUInt16LE(32, 12); head.writeUInt32LE(data.length, 14); head.writeUInt32LE(22, 18);
    return Buffer.concat([head, data]);
  };
  const png = answers({ "https://app.example.test/favicon.ico": ico(await colour("#00ff00", 32), 32) });
  assert.deepEqual(await centre(await findSiteIcon([site], png.request)), [0, 255, 0, 255]);

  const palette = Buffer.alloc(40 + 2 * 4 + 16 * 4 + 16 * 4);
  palette.writeUInt32LE(40, 0); palette.writeInt32LE(16, 4); palette.writeInt32LE(32, 8); palette.writeUInt16LE(1, 12); palette.writeUInt16LE(1, 14);
  palette.writeUInt32LE(0x0000ff, 44); // Second colour: blue, stored as B, G, R.
  palette.writeUInt8(255, 44); palette.writeUInt8(0, 45); palette.writeUInt8(0, 46);
  palette.fill(0xff, 48, 48 + 64);
  const bitmap = answers({ "https://app.example.test/favicon.ico": ico(palette, 16) });
  assert.deepEqual(await centre(await findSiteIcon([site], bitmap.request)), [0, 0, 255, 255]);
});

test("a site without a usable icon gives none, and the requests stay bounded", async () => {
  const { request, asked } = answers({ "https://app.example.test/": '<link rel="icon" href="/x.png">'.repeat(3) + Array.from({ length: 50 }, (_, i) => `<link rel="icon" href="/${i}.png">`).join("") });
  assert.equal(await findSiteIcon([site], request), null);
  assert.ok(asked.length <= 7);
  const loop = answers({ "https://app.example.test/": { redirect: "/" }, "https://app.example.test/favicon.ico": { redirect: "/favicon.ico" } });
  assert.equal(await findSiteIcon([site], loop.request), null);
});

test("addresses chosen by others never reach the internal network", async () => {
  for (const address of ["127.0.0.1", "10.0.0.8", "192.168.1.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd00::1"]) assert.equal(isPublicAddress(address), false, address);
  assert.equal(isPublicAddress("1.1.1.1"), true);
  for (const url of ["https://localhost/", "https://127.0.0.1/", "https://[::1]/", "http://example.com/", "https://user:pass@example.com/"]) {
    await assert.rejects(publicRequest(new URL(url), { timeoutMs: 2000 }), url);
  }
});
