<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import Select from "@/components/ui/Select.vue";
import Textarea from "@/components/ui/Textarea.vue";
import ScopePicker from "@/components/shell/ScopePicker.vue";
import { errorText, lines } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { isPreviewMode } from "@/lib/preview-mode";
import { useReady } from "@/lib/resource";

const ready = useReady();
const form = reactive({ name: "", contactEmail: "", description: "", clientType: "public", redirectUris: "", homepageUrl: "", privacyPolicyUrl: "", postLogoutRedirectUris: "", backchannelLogoutUri: "" });
const scopes = ref<string[]>(["profile", "email"]);
const types = [{ label: "Navegador o móvil, sin secreto", value: "public" }, { label: "Servidor, con secreto", value: "confidential" }];
const signedIn = ref(false);
const busy = ref(false);
const error = ref("");
const sent = ref("");

onMounted(async () => {
  if (isPreviewMode() && new URLSearchParams(location.search).get("preview_state") === "submitted") sent.value = "Atlas";
  const me = await identityApi<{ email: string }>("/api/auth/me").catch(() => null);
  if (!me) return;
  signedIn.value = true;
  form.contactEmail ||= me.email;
});

async function submit() {
  error.value = "";
  busy.value = true;
  try {
    await identityApi("/api/public/applications", { method: "POST", body: {
      ...form, redirectUris: lines(form.redirectUris), postLogoutRedirectUris: form.postLogoutRedirectUris.trim() ? lines(form.postLogoutRedirectUris) : undefined,
      scopes: ["openid", ...scopes.value],
    } });
    sent.value = form.name;
  } catch (cause) { error.value = errorText(cause, "No se pudo enviar la solicitud."); }
  finally { busy.value = false; }
}
</script>

<template>
  <div v-if="sent" class="notice notice--good" role="status">
    <span><strong>Solicitud de {{ sent }} enviada.</strong> Comprobaremos el dominio y las direcciones antes de activarla.
      <template v-if="signedIn">Sigue su estado y consigue las credenciales en <a href="/cuenta#integrations">Mis integraciones</a>.</template>
      <template v-else>Te escribiremos al correo que has indicado.</template></span>
  </div>
  <form v-else class="form-grid" @submit.prevent="submit">
      <fieldset class="form-fields" :disabled="!ready">
    <p v-if="!signedIn" class="notice">Si <a href="/">inicias sesión</a> antes de enviarla, podrás seguir la solicitud y ver las credenciales en tu cuenta.</p>
    <Input id="request-name" v-model="form.name" label="Nombre de la aplicación" maxlength="100" required />
    <Input id="request-email" v-model="form.contactEmail" label="Correo de contacto" type="email" autocomplete="email" maxlength="320" required />
    <Textarea id="request-description" v-model="form.description" class="span" label="Qué hace y para qué necesita la cuenta" :rows="3" :maxlength="1000" required />
    <Select id="request-type" v-model="form.clientType" label="Dónde se ejecuta" :options="types" />
    <Input id="request-homepage" v-model="form.homepageUrl" label="Página principal (opcional)" placeholder="https://" inputmode="url" />
    <Textarea id="request-redirects" v-model="form.redirectUris" class="span" label="Direcciones de retorno" placeholder="https://tu-sitio.com/auth/callback" hint="Una por línea, exactas. HTTPS, salvo en localhost." :rows="2" required />
    <ScopePicker v-model="scopes" legend="Qué necesitas pedir" />
    <Input id="request-privacy" v-model="form.privacyPolicyUrl" class="span" label="Política de privacidad (opcional)" placeholder="https://" inputmode="url" />
    <Textarea id="request-post-logout" v-model="form.postLogoutRedirectUris" class="span" label="A dónde volver al cerrar sesión (opcional)" hint="Una por línea." :rows="2" />
    <Input id="request-backchannel" v-model="form.backchannelLogoutUri" class="span" label="Dirección de aviso de cierre de sesión (opcional)" placeholder="https://tu-sitio.com/auth/backchannel-logout" inputmode="url" />
    <p v-if="error" class="notice notice--bad" role="alert">{{ error }}</p>
    <div class="form-actions"><Button type="submit" :loading="busy">Enviar solicitud</Button></div>
    </fieldset>
  </form>
</template>
