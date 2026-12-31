<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from "vue";
import { KeyRound } from "@lucide/vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import Modal from "@/components/ui/Modal.vue";
import ToastViewport from "@/components/ui/ToastViewport.vue";
import { confirmation, identityCheck, toasts } from "@/lib/feedback";
import { errorText } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { confirmWithPasskey, passkeysSupported, wasDismissed } from "@/lib/passkeys";

const mounted = ref(false);
const password = ref("");
const busy = ref<"" | "password" | "passkey">("");
const error = ref("");
const passkeys = ref(false);
onMounted(() => { mounted.value = true; passkeys.value = passkeysSupported(); });

watch(identityCheck, async (request) => {
  password.value = "";
  error.value = "";
  busy.value = "";
  if (!request) return;
  await nextTick();
  requestAnimationFrame(() => document.getElementById("identity-check-password")?.focus());
});

function settleConfirmation(value: boolean) {
  const pending = confirmation.value;
  confirmation.value = null;
  pending?.resolve(value);
}
function settleIdentity(value: boolean) {
  const pending = identityCheck.value;
  identityCheck.value = null;
  pending?.resolve(value);
}

async function check(kind: "password" | "passkey") {
  if (busy.value) return;
  error.value = "";
  busy.value = kind;
  try {
    if (kind === "passkey") await confirmWithPasskey();
    else await identityApi("/api/auth/reauthenticate", { method: "POST", body: { password: password.value } });
    settleIdentity(true);
  } catch (cause) {
    busy.value = "";
    if (!wasDismissed(cause)) error.value = errorText(cause, "No se pudo comprobar tu identidad.");
  }
}
</script>

<template>
  <div v-if="mounted">
    <ToastViewport v-model="toasts" label="Avisos" position="bottom-center" />
    <Modal id="confirm-dialog" :model-value="Boolean(confirmation)" :title="confirmation?.title ?? ''" :description="confirmation?.description" size="sm" close-label="Cancelar" @update:model-value="settleConfirmation(false)">
      <div class="form-actions">
        <Button variant="outline" color="secondary" @click="settleConfirmation(false)">Cancelar</Button>
        <Button @click="settleConfirmation(true)">{{ confirmation?.action }}</Button>
      </div>
    </Modal>
    <Modal id="identity-check" :model-value="Boolean(identityCheck)" title="Confirma que eres tú" description="Este cambio es delicado y ha pasado un rato desde que entraste." size="sm" close-label="Cancelar" @update:model-value="settleIdentity(false)">
      <form class="auth-form" @submit.prevent="check('password')">
        <Input id="identity-check-password" v-model="password" label="Contraseña" type="password" autocomplete="current-password" required />
        <p v-if="error" class="notice notice--bad" role="alert">{{ error }}</p>
        <Button class="wide" type="submit" :loading="busy === 'password'" :disabled="Boolean(busy)">Continuar</Button>
        <Button v-if="passkeys" class="wide" variant="outline" color="secondary" :prefix-icon="KeyRound" :loading="busy === 'passkey'" :disabled="Boolean(busy)" @click="check('passkey')">Usar una llave de acceso</Button>
      </form>
    </Modal>
  </div>
</template>
