import bcrypt from "bcryptjs";
import { HttpError } from "./types";

/**
 * bcryptjs runs on the only thread that serves pages, tokens and sign-ins. Running several at once finishes none of them
 * sooner and leaves less room for everything else, so they go one by one and a flood is turned away instead of piling up.
 */
const MAX_WAITING = 32;
const waiting: (() => void)[] = [];
let running = false;

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running) {
    if (waiting.length >= MAX_WAITING) throw new HttpError(503, "Hay demasiadas peticiones en este momento. Vuelve a probar en unos segundos.", "busy");
    // The turn is handed over directly, so `running` stays true in between.
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running = true;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running = false;
  }
}

export const bcryptHash = (value: string, rounds: number) => inTurn(() => bcrypt.hash(value, rounds));
export const bcryptCompare = (value: string, hash: string) => inTurn(() => bcrypt.compare(value, hash));
