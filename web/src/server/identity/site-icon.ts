import sharp from "sharp";
import { LOGO_TYPE, clientLogoUrl, drawLogo } from "./client-repository";
import { publicRequest, type PublicResponse } from "./public-request";
import { getStore } from "./storage";
import type { OAuthClient } from "./types";

const PAGE_BYTES = 1024 * 1024;
const ICON_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 4;
const MAX_CANDIDATES = 5;
const RETRY_AFTER_MS = 7 * 24 * 60 * 60_000;
const MAX_PIXELS = 12_000_000;

type SiteRequest = (url: URL, maxBytes: number) => Promise<PublicResponse>;

const requestSite: SiteRequest = (url, maxBytes) => publicRequest(url, {
  timeoutMs: REQUEST_TIMEOUT_MS, maxBytes,
  headers: { Accept: "text/html,image/*;q=0.9,*/*;q=0.5", "Accept-Encoding": "identity", "User-Agent": "Mozilla/5.0 (compatible; IdentityIconFetcher/1.0)" },
});

/**
 * Copies the favicon of an app's site as its logo. It is a copy, not a link: opening a sign-in screen tells the app
 * nothing, and the picture people saw cannot change on its own. Never throws, since an icon is only a finishing touch.
 */
export async function adoptSiteIcon(client: OAuthClient, options: { replace?: boolean; request?: SiteRequest } = {}): Promise<string | null> {
  if (!options.replace && (client.logoContentType || client.logoSource === "none")) return null;
  try {
    const icon = await findSiteIcon(siteAddresses(client), options.request);
    const { collections } = await getStore();
    const now = new Date();
    // Finding it takes a moment, and an administrator may have uploaded a logo meanwhile.
    const untouched = options.replace ? {} : { logoContentType: { $exists: false }, logoSource: { $ne: "none" as const } };
    const stored = await collections.clients.updateOne({ _id: client._id, ...untouched }, { $set: {
      logoCheckedAt: now, ...(icon ? { logo: icon, logoContentType: LOGO_TYPE, logoUpdatedAt: now, logoSource: "site" as const } : {}),
    } });
    return icon && stored.matchedCount ? clientLogoUrl({ clientId: client.clientId, logoContentType: LOGO_TYPE, logoUpdatedAt: now }) : null;
  } catch {
    console.warn("Could not copy the icon of a site.", client.clientId);
    return null;
  }
}

/** Fills in the apps connected before icons were copied, one at a time and without holding up the start. */
export async function adoptMissingSiteIcons(): Promise<void> {
  try {
    const { collections } = await getStore();
    const clients = await collections.clients.find({
      logoContentType: { $exists: false }, logoSource: { $ne: "none" }, disabled: { $ne: true },
      $or: [{ logoCheckedAt: { $exists: false } }, { logoCheckedAt: { $lt: new Date(Date.now() - RETRY_AFTER_MS) } }],
    }).limit(200).toArray();
    for (const client of clients) await adoptSiteIcon(client);
  } catch { console.warn("Could not look for missing site icons."); }
}

function siteAddresses(client: OAuthClient): URL[] {
  const addresses = [client.homepageUrl, ...client.redirectUris.map((uri) => { try { return new URL(uri).origin; } catch { return ""; } })];
  return [...new Set(addresses)].flatMap((address) => {
    try { const url = new URL(address ?? ""); return url.protocol === "https:" ? [url] : []; } catch { return []; }
  }).slice(0, 3);
}

export async function findSiteIcon(sites: URL[], request: SiteRequest = requestSite): Promise<Buffer | null> {
  for (const site of sites) {
    const page = await follow(site, PAGE_BYTES, request).catch(() => null);
    const base = page?.url ?? site;
    const declared = page ? iconLinks(page.response.body.toString("utf8"), base) : [];
    for (const candidate of [...declared.slice(0, MAX_CANDIDATES), new URL("/favicon.ico", base).href]) {
      try {
        const bytes = candidate.startsWith("data:") ? inlineIcon(candidate) : (await follow(new URL(candidate), ICON_BYTES, request)).response.body;
        return await redraw(bytes);
      } catch { /* Try the next one. */ }
    }
  }
  return null;
}

async function follow(start: URL, maxBytes: number, request: SiteRequest): Promise<{ url: URL; response: PublicResponse }> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await request(url, maxBytes);
    const location = response.headers.location;
    if (response.status >= 300 && response.status < 400 && typeof location === "string") { url = new URL(location, url); continue; }
    if (response.status !== 200 || !response.body.length) throw new Error("The site did not answer.");
    return { url, response };
  }
  throw new Error("Too many redirects.");
}

/** The icons a page declares, sharpest first. */
export function iconLinks(html: string, base: URL): string[] {
  const found: { href: string; size: number }[] = [];
  for (const [tag] of html.matchAll(/<link\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
    const rel = attribute(tag, "rel").toLowerCase().split(/\s+/);
    const touch = rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed");
    if (!touch && !rel.includes("icon")) continue;
    // Some sites offer a second icon for dark tabs, which can vanish on the light tile used here.
    if (/dark/i.test(attribute(tag, "media"))) continue;
    const href = attribute(tag, "href");
    let url: URL;
    try { url = new URL(href, base); } catch { continue; }
    if (url.protocol !== "https:" && url.protocol !== "data:") continue;
    const sizes = [...attribute(tag, "sizes").matchAll(/(\d+)x\d+/gi)].map((match) => Number(match[1]));
    const vector = attribute(tag, "type").includes("svg") || /\.svg$/i.test(url.pathname) || attribute(tag, "sizes").toLowerCase() === "any" && !/\.ico$/i.test(url.pathname);
    found.push({ href: url.href, size: vector ? 1024 : sizes.length ? Math.max(...sizes) : touch ? 180 : 32 });
  }
  return [...new Set(found.sort((a, b) => b.size - a.size).map((icon) => icon.href))];
}

function attribute(tag: string, name: string): string {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? "").replaceAll("&amp;", "&").trim();
}

function inlineIcon(source: string): Buffer {
  const comma = source.indexOf(",");
  if (comma < 0 || source.length > ICON_BYTES) throw new Error("Unusable inline icon.");
  const data = decodeURIComponent(source.slice(comma + 1));
  return /;base64$/i.test(source.slice(0, comma)) ? Buffer.from(data, "base64") : Buffer.from(data, "utf8");
}

/** Nothing of the original file is kept: what is stored is always a PNG drawn here. */
async function redraw(bytes: Buffer): Promise<Buffer> {
  const options = { failOn: "error", limitInputPixels: MAX_PIXELS } as const;
  if (bytes.length > 6 && bytes.readUInt32LE(0) === 0x00010000) {
    const frame = largestIcoFrame(bytes);
    return drawLogo("raw" in frame ? sharp(frame.raw, { raw: { width: frame.width, height: frame.height, channels: 4 } }) : sharp(frame.png, options), { enlarge: true });
  }
  const { format, width = 0, height = 0 } = await sharp(bytes, options).metadata();
  if (!format || !["png", "jpeg", "webp", "gif", "svg"].includes(format) || width < 8 || height < 8) throw new Error("Unusable icon.");
  // Vector icons often declare 16 px; drawing them at a higher density keeps their edges.
  const density = format === "svg" ? Math.min(2400, Math.max(72, Math.ceil(72 * 256 / Math.max(width, height)))) : undefined;
  return drawLogo(sharp(bytes, { ...options, ...(density ? { density } : {}) }), { enlarge: true });
}

type IcoFrame = { png: Buffer } | { raw: Buffer; width: number; height: number };

/** `.ico` files hold several pictures, each a PNG or an old Windows bitmap, and sharp reads neither from inside one. */
export function largestIcoFrame(file: Buffer): IcoFrame {
  const count = Math.min(file.readUInt16LE(4), 64);
  const frames = Array.from({ length: count }, (_, index) => {
    const entry = 6 + index * 16;
    const start = file.readUInt32LE(entry + 12);
    return { size: file[entry] || 256, depth: file.readUInt16LE(entry + 6), data: file.subarray(start, start + file.readUInt32LE(entry + 8)) };
  }).sort((a, b) => b.size - a.size || b.depth - a.depth);
  for (const { data } of frames) {
    try {
      if (data.readUInt32BE(0) === 0x89504e47) return { png: data };
      return bitmap(data);
    } catch { /* A damaged picture does not spoil the others. */ }
  }
  throw new Error("Unusable icon.");
}

function bitmap(data: Buffer): IcoFrame {
  const header = data.readUInt32LE(0);
  const width = data.readInt32LE(4);
  // The height counts the colours and, below them, the transparency mask.
  const height = data.readInt32LE(8) / 2;
  const depth = data.readUInt16LE(14);
  if (header < 40 || !Number.isInteger(height) || width < 8 || width > 256 || height < 8 || height > 256 || data.readUInt32LE(16) !== 0 || ![1, 4, 8, 24, 32].includes(depth)) {
    throw new Error("Unsupported bitmap.");
  }
  const colours = depth <= 8 ? data.readUInt32LE(32) || 2 ** depth : 0;
  const pixels = header + colours * 4;
  const stride = Math.ceil(width * depth / 32) * 4;
  const mask = pixels + stride * height;
  const maskStride = Math.ceil(width / 32) * 4;
  const raw = Buffer.alloc(width * height * 4);
  let opaque = false;
  for (let y = 0; y < height; y++) {
    const row = pixels + (height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 4;
      const colour = depth > 8 ? row + x * depth / 8
        : header + (data.readUInt8(row + Math.floor(x * depth / 8)) >> (8 - depth - (x * depth) % 8) & 2 ** depth - 1) * 4;
      raw[target] = data.readUInt8(colour + 2);
      raw[target + 1] = data.readUInt8(colour + 1);
      raw[target + 2] = data.readUInt8(colour);
      raw[target + 3] = depth === 32 ? data.readUInt8(colour + 3) : 255;
      opaque ||= depth === 32 && raw[target + 3] > 0;
    }
  }
  // Without its own transparency the picture relies on the mask.
  if (depth !== 32 || !opaque) {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const byte = data[mask + (height - 1 - y) * maskStride + (x >> 3)] ?? 0;
      raw[(y * width + x) * 4 + 3] = byte >> (7 - (x & 7)) & 1 ? 0 : 255;
    }
  }
  return { raw, width, height };
}
