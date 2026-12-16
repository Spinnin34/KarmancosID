<script setup lang="ts">
import { onMounted, ref } from "vue";
import Button from "@/components/ui/Button.vue";
import InputOTP from "@/components/ui/InputOTP.vue";
import Spinner from "@/components/ui/Spinner.vue";
import { withIdentityCheck } from "@/lib/feedback";
import { errorText } from "@/lib/format";
import { IdentityApiError, identityApi } from "@/lib/identity-api";

const emit = defineEmits<{ done: [codes: string[], next: string | undefined]; cancel: [] }>();
const secret = ref("");
const qr = ref("");
const code = ref("");
const busy = ref(false);
const error = ref("");

async function load() {
  const setup = await withIdentityCheck(() => identityApi<{ secret: string; uri: string }>("/api/auth/mfa/setup", { cache: "no-store" }));
  if (!setup) { emit("cancel"); return; }
  secret.value = setup.secret;
  // Drawn here: the secret never leaves the page.
  const { default: QRCode } = await import("qrcode");
  qr.value = await QRCode.toDataURL(setup.uri, { errorCorrectionLevel: "M", margin: 1, width: 360 }).catch(() => "");
}

onMounted(() => load().catch((cause: unknown) => { error.value = errorText(cause, "No se pudo preparar la verificación."); }));

async function verify() {
  if (busy.value || code.value.length !== 6) return;
  error.value = "";
  busy.value = true;
  try {
    const result = await identityApi<{ recoveryCodes: string[]; next?: string }>("/api/auth/mfa/setup/verify", { method: "POST", body: { code: code.value } });
    emit("done", result.recoveryCodes, result.next);
  } catch (cause) {
    code.value = "";
    error.value = errorText(cause, "No se pudo comprobar el código.");
    if (cause instanceof IdentityApiError && cause.status === 410) {
      await load().then(() => { error.value = "El código QR había caducado. Escanea este nuevo."; }).catch(() => undefined);
    }
  } finally { busy.value = false; }
}
</script>

<template>
  <div v-if="!secret && !error" class="auth-wait"><Spinner label="Preparando el código QR" color="primary" /></div>
  <p v-else-if="!secret" class="notice notice--bad" role="alert">{{ error }}</p>
  <form v-else class="auth-form" @submit.prevent="verify">
    <ol class="steps">
      <li>
        <strong>Escanea este código con tu aplicación de autenticación</strong>
        <div class="qr"><img v-if="qr" :src="qr" alt="Código QR para añadir Karmancos ID a la aplicación de autenticación" width="180" height="180" /><span v-else>Usa la clave manual</span></div>
        <details class="small"><summary class="text-button">No puedo escanearlo</summary><p class="muted">Añade esta clave en la aplicación, basada en tiempo:</p><code>{{ secret }}</code></details>
      </li>
      <li>
        <strong>Escribe el código que aparece</strong>
        <InputOTP id="mfa-setup-code" v-model="code" label="Código de seis cifras" :length="6" size="lg" grouped fluid :disabled="busy" required @complete="verify" />
      </li>
    </ol>
    <p v-if="error" class="notice notice--bad" role="alert">{{ error }}</p>
    <Button class="wide" type="submit" :loading="busy" :disabled="code.length !== 6">Activar verificación en dos pasos</Button>
  </form>
</template>
