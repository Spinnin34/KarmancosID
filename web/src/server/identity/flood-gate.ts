import { clientNetwork } from "./http";

/**
 * A first, coarse limit kept in memory. The precise ones live in MongoDB and write on every attempt, so on their own a
 * flood would still fill the database with the records meant to stop it. Restarting forgets the counts, which is fine here.
 */
const WINDOW_MS = 10 * 60_000;
const MAX_ENTRIES = 50_000;
let windowStartedAt = 0;
const counts = new Map<string, number>();

export function withinFloodLimit(request: Request, kind: string, limit: number, now = Date.now()): boolean {
  if (now - windowStartedAt >= WINDOW_MS || counts.size >= MAX_ENTRIES) {
    counts.clear();
    windowStartedAt = now;
  }
  const key = `${kind}\0${clientNetwork(request)}`;
  const count = (counts.get(key) ?? 0) + 1;
  counts.set(key, count);
  return count <= limit;
}
