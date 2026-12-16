<script setup lang="ts">
import { ref } from "vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import AuthFrame from "./AuthFrame.vue";
import PasswordField from "./PasswordField.vue";
import { errorText } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useReady } from "@/lib/resource";

const ready = useReady();
const code = ref("");
const password = ref("");
const busy = ref(false);
const error = ref("");
const done = ref("");

async function submit() {
  error.value = "";
  busy.value = true;
  try {
    const result = await identityApi<{ message?: string }>("/api/auth/recovery/complete", {
      method: "POST", body: { recoveryCode: code.value.trim(), newPassword: password.value },
    });
    done.value = result.message ?? "Contraseña actualizada.";
    password.value = "";
  } catch (cause) {
    error.value = errorText(cause, "No se pudo completar la recuperación.");
  } finally { busy.value = false; }
}
</script>

<template>
  <AuthFrame title="Recupera tu acceso">
    <template #lead>Pide un código a una persona administradora de Karmancos y elige una contraseña nueva.</template>
    <div v-if="done" class="auth-form">
      <p class="notice notice--good" role="status">{{ done }}</p>
      <div class="auth-row"><a href="/login">Iniciar sesión</a></div>
    </div>
    <form v-else class="auth-form" @submit.prevent="submit">
      <fieldset class="form-fields" :disabled="!ready">
      <Input id="recovery-code" v-model="code" label="Código de recuperación" hint="Caduca pronto y solo sirve una vez." autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" required />
      <PasswordField id="recovery-password" v-model="password" label="Contraseña nueva" hint="12 caracteres o más." autocomplete="new-password" :minlength="12" />
      <p v-if="error" class="notice notice--bad" role="alert">{{ error }}</p>
      <Button class="wide" type="submit" :loading="busy">Cambiar contraseña</Button>
      <div class="auth-row"><a href="/login">Volver a iniciar sesión</a></div>
    </fieldset>
    </form>
  </AuthFrame>
</template>
