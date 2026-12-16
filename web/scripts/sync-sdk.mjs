// Publishes the SDK at /sdk/v1.js, so a site can use it without a package manager.
import { copyFile, mkdir } from "node:fs/promises";

const target = new URL("../public/sdk/v1.js", import.meta.url);
await mkdir(new URL(".", target), { recursive: true });
await copyFile(new URL("../../sdk/index.js", import.meta.url), target);
