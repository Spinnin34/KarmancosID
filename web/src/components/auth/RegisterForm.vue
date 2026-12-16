<script setup lang="ts">
import { onMounted, ref } from "vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import AuthFrame from "./AuthFrame.vue";
import PasswordField from "./PasswordField.vue";
import { errorText, safePath } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useReady } from "@/lib/resource";

const ready = useReady();
const username = ref("");
const firstName = ref("");
const lastName = ref("");
const email = ref("");
const password = ref("");
const busy = ref(false);
const error = ref("");
const appName = ref("");

onMounted(async () => {
  if (new URLSearchParams(location.search).get("continue") !== "1") return;
  const context = await identityApi<{ requested: boolean; name: string }>("/api/auth/continue").catch(() => null);
  if (context?.requested) appName.value = context.name;
});

async function submit() {
  error.value = "";
  busy.value = true;
  try {
    const result = await identityApi<{ next?: string }>("/api/auth/register", { method: "POST", body: {
      username: username.value.trim().toLowerCase(), firstName: firstName.value.trim(), lastName: lastName.value.trim(),
      email: email.value.trim().toLowerCase(), password: password.value, continueAuthorization: Boolean(appName.value),
    } });
    location.assign(safePath(result.next, "/cuenta"));
  } catch (cause) {
    error.value = errorText(cause, "No se pudo crear la cuenta con esos datos.");
    busy.value = false;
  }
}
</script>

<template>
  <AuthFrame title="Crea tu cuenta">
    <template #lead>
      <template v-if="appName">para continuar en <strong>{{ appName }}</strong></template>
      <template v-else>Una sola cuenta para todos los servicios Karmancos.</template>
    </template>
    <form class="auth-form" @submit.prevent="submit">
      <fieldset class="form-fields" :disabled="!ready">
      <div class="field-pair">
        <Input id="register-first-name" v-model="firstName" label="Nombre" autocomplete="given-name" maxlength="80" required />
        <Input id="register-last-name" v-model="lastName" label="Apellido" autocomplete="family-name" maxlength="80" required />
      </div>
      <Input id="register-username" v-model="username" label="Usuario" hint="De 3 a 32 letras o números. También valen punto, guion y guion bajo." autocomplete="username" autocapitalize="none" spellcheck="false" minlength="3" maxlength="32" pattern="[A-Za-z0-9._\-]+" required />
      <Input id="register-email" v-model="email" label="Correo electrónico" type="email" autocomplete="email" maxlength="320" required />
      <PasswordField id="register-password" v-model="password" label="Contraseña" hint="12 caracteres o más. Una frase es fácil de recordar." autocomplete="new-password" :minlength="12" />
      <p v-if="error" class="notice notice--bad" role="alert">{{ error }}</p>
      <Button class="wide" type="submit" :loading="busy">Crear cuenta</Button>
      <div class="auth-row"><span class="muted small">¿Ya tienes cuenta?</span><a href="/login">Iniciar sesión</a></div>
    </fieldset>
    </form>
  </AuthFrame>
</template>
