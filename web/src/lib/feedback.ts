import { shallowRef } from "vue";
import { IdentityApiError, identityApi, type IdentityRequestInit } from "./identity-api";

interface ConfirmOptions { title: string; description: string; action: string }
interface Toast { id: string; title: string; color: "success" | "destructive"; closeLabel: string; duration: number }
interface Pending { resolve: (value: boolean) => void }

export const toasts = shallowRef<readonly Toast[]>([]);
export const confirmation = shallowRef<(ConfirmOptions & Pending) | null>(null);
export const identityCheck = shallowRef<Pending | null>(null);

let sequence = 0;
export function notify(title: string, color: "success" | "destructive" = "success") {
  toasts.value = [...toasts.value, {
    id: `toast-${++sequence}`, title, color, closeLabel: "Cerrar aviso", duration: color === "destructive" ? 8000 : 4500,
  }];
}

export function askToConfirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => { confirmation.value = { ...options, resolve }; });
}

/** Runs an action and, if the server wants to know it is really them, asks and tries once more. Returns undefined if they give up. */
export async function withIdentityCheck<T>(action: () => Promise<T>): Promise<T | undefined> {
  try { return await action(); }
  catch (cause) {
    if (!(cause instanceof IdentityApiError) || cause.code !== "reauthentication_required") throw cause;
  }
  const confirmed = await new Promise<boolean>((resolve) => { identityCheck.value = { resolve }; });
  return confirmed ? action() : undefined;
}

/** The person closed the identity check. `useAction` stops there without showing an error. */
export class ActionCancelled extends Error {}

/** A change from the console. The server asks administrators to confirm who they are when they signed in a while ago. */
export async function adminChange<T>(path: string, init: IdentityRequestInit): Promise<T> {
  const done = await withIdentityCheck(async () => ({ value: await identityApi<T>(path, init) }));
  if (!done) throw new ActionCancelled();
  return done.value;
}
