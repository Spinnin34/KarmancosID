/**
 * Draws the files that carry the mark outside the page: the installable icons, the Apple touch icon
 * and the picture a link shows when someone pastes it somewhere. Run it again whenever the mark changes.
 *
 *   bun run brand:assets
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const mark = fileURLToPath(new URL("../public/images/karmancos-id-mark.png", import.meta.url));

const GROUND = "#050506";
const INK = "#f6f6f7";
const SOFT = "#9b9ba1";

const logo = await readFile(publicDir + "logo.svg");
async function icon(size, share = 1) {
  const width = Math.round(size * share);
  const inner = await sharp(logo, { density: 576 }).resize(width, width).png().toBuffer();
  return sharp({ create: { width: size, height: size, channels: 3, background: "#101013" } })
    .composite([{ input: inner, gravity: "centre" }])
    .removeAlpha().png({ compressionLevel: 9 }).toBuffer();
}

/** 1200×630, the size every chat and social preview crops from. */
async function opengraph() {
  const inner = await sharp(mark).resize({ width: 132, fit: "inside" }).toBuffer();
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <text x="96" y="372" font-family="Segoe UI, Inter, Helvetica, Arial, sans-serif" font-size="78" font-weight="600" letter-spacing="-2" fill="${INK}">Karmancos ID</text>
    <text x="96" y="438" font-family="Segoe UI, Inter, Helvetica, Arial, sans-serif" font-size="34" fill="${SOFT}">Una cuenta para todos los servicios de Karmancos.</text>
  </svg>`;
  return sharp({ create: { width: 1200, height: 630, channels: 4, background: GROUND } })
    .composite([
      { input: inner, top: 150, left: 96 },
      { input: Buffer.from(text), top: 0, left: 0 },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}


const files = [
  ["favicon.svg", logo],
  ["images/icon-192.png", await icon(192)],
  ["images/icon-512.png", await icon(512)],
  // Android crops a maskable icon to its own shape, so the mark stays inside the safe circle.
  ["images/icon-maskable-512.png", await icon(512, 0.78)],
  ["apple-touch-icon.png", await icon(180)],
  ["images/karmancos-id-180.png", await icon(180)],
  ["images/og.png", await opengraph()],
];

await mkdir(publicDir + "images", { recursive: true });
for (const [name, body] of files) {
  await writeFile(publicDir + name, body);
  console.log(`${name} ${(body.length / 1024).toFixed(1)} kB`);
}
