import { onMounted, ref, shallowRef } from "vue";
import { ActionCancelled, notify } from "./feedback";
import { errorText } from "./format";

/** One read from the server with its loading and error state. Keeps the previous value on screen while it refreshes. */
export function useResource<T>(loader: () => Promise<T>) {
  const data = shallowRef<T | null>(null);
  const error = ref("");
  const loading = ref(true);
  let latest = 0;
  async function reload() {
    const request = ++latest;
    loading.value = true;
    error.value = "";
    try {
      const value = await loader();
      // A slow answer to an earlier search must not replace the one on screen.
      if (request === latest) data.value = value;
    } catch (cause) {
      if (request !== latest) return;
      error.value = errorText(cause, "No se pudo cargar esta sección.");
      // With something already on screen the error has no place of its own.
      if (data.value !== null) notify(error.value, "destructive");
    } finally { if (request === latest) loading.value = false; }
  }
  onMounted(reload);
  return { data, error, loading, reload };
}

/** The server sends the form before its script arrives, and whatever is typed until then would be lost. */
export function useReady() {
  const ready = ref(false);
  onMounted(() => { ready.value = true; });
  return ready;
}

/** Runs one action at a time and reports a failure. `busy` names the one in progress. Resolves to whether it finished. */
export function useAction() {
  const busy = ref("");
  async function run(name: string, action: () => Promise<unknown>, failure = "No se pudo completar el cambio."): Promise<boolean> {
    if (busy.value) return false;
    busy.value = name;
    try { await action(); return true; }
    catch (cause) {
      if (!(cause instanceof ActionCancelled)) notify(errorText(cause, failure), "destructive");
      return false;
    }
    finally { busy.value = ""; }
  }
  return { busy, run };
}
