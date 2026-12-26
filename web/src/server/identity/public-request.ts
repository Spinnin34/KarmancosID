import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

type ResolvedAddress = { address: string; family: number };

export interface PublicRequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: Buffer;
  timeoutMs: number;
  /** How much of the answer to read. Nothing by default: most callers only need the status. */
  maxBytes?: number;
}

export interface PublicResponse { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }

/**
 * Calls an address that someone else chose. It connects to the public address it has just checked, so a name cannot
 * lead to the internal network, and it does not follow redirects: each hop has to come back through here.
 */
export async function publicRequest(url: URL, options: PublicRequestOptions): Promise<PublicResponse> {
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Only plain HTTPS addresses are allowed.");
  const deadline = Date.now() + options.timeoutMs;
  const addresses = await lookupWithTimeout(url.hostname.replace(/^\[|\]$/g, ""), options.timeoutMs);
  const address = addresses.find((candidate) => isPublicAddress(candidate.address));
  if (!address) throw new Error("The address is not public.");
  return send(url, options, address, Math.max(1, deadline - Date.now()));
}

function lookupWithTimeout(hostname: string, timeoutMs: number): Promise<ResolvedAddress[]> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("DNS lookup timed out.")), timeoutMs);
    void lookup(hostname, { all: true, verbatim: true }).then((addresses) => {
      clearTimeout(timeout);
      resolve(addresses);
    }, (error: unknown) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

function send(url: URL, options: PublicRequestOptions, address: ResolvedAddress, timeoutMs: number): Promise<PublicResponse> {
  const { method = "GET", headers, body, maxBytes = 0 } = options;
  return new Promise((resolve, reject) => {
    const fail = (error: unknown) => { clearTimeout(timeout); reject(error); };
    const timeout = setTimeout(() => { request.destroy(); fail(new Error("The request timed out.")); }, timeoutMs);
    const request = httpsRequest(url, {
      method,
      headers: { ...headers, ...(body ? { "Content-Length": String(body.byteLength) } : {}) },
      // Node asks for every address (`all`) since it races families; answering with one string makes the request fail.
      lookup: (_hostname, lookupOptions, callback) => {
        if (lookupOptions.all) callback(null, [address]);
        else callback(null, address.address, address.family);
      },
    }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const finish = () => {
        clearTimeout(timeout);
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) });
      };
      if (!maxBytes) { finish(); response.destroy(); return; }
      response.on("data", (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > maxBytes) { response.destroy(); fail(new Error("The answer is too large.")); return; }
        chunks.push(chunk);
      });
      response.once("end", finish);
      response.once("error", fail);
    });
    request.once("error", fail);
    request.end(body);
  });
}

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [first, second, third] = address.split(".").map(Number);
    if (first === 0 || first === 10 || first === 127 || first >= 224) return false;
    if (first === 100 && second >= 64 && second <= 127) return false;
    if (first === 169 && second === 254) return false;
    if (first === 172 && second >= 16 && second <= 31) return false;
    if (first === 192 && (second === 0 || second === 168 || (second === 88 && third === 99))) return false;
    if (first === 192 && second === 0 && third === 2) return false;
    if (first === 198 && (second === 18 || second === 19 || (second === 51 && third === 100))) return false;
    if (first === 203 && second === 0 && third === 113) return false;
    return true;
  }
  if (isIP(address) !== 6) return false;

  const groups = ipv6Groups(address);
  if (!groups) return false;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const mappedIpv4 = [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join(".");
    return isPublicAddress(mappedIpv4);
  }
  if ((groups[0] & 0xe000) !== 0x2000) return false;
  if (groups[0] === 0x2001 && (groups[1] === 0x0db8 || groups[1] === 0 || groups[1] === 0x0020)) return false;
  if (groups[0] === 0x2002) return false;
  return true;
}

function ipv6Groups(address: string): number[] | null {
  let normalized = address.toLowerCase();
  if (normalized.includes(".")) {
    const lastColon = normalized.lastIndexOf(":");
    const octets = normalized.slice(lastColon + 1).split(".").map(Number);
    if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${high}:${low}`;
  }

  const parts = normalized.split("::");
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const zeros = 8 - left.length - right.length;
  if ((parts.length === 1 && zeros !== 0) || (parts.length === 2 && zeros < 1)) return null;
  const groups = [...left, ...Array(zeros).fill("0"), ...right].map((group) => Number.parseInt(group, 16));
  return groups.length === 8 && groups.every((group) => Number.isInteger(group) && group >= 0 && group <= 0xffff) ? groups : null;
}
