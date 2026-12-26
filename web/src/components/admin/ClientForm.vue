<script setup lang="ts">
import { computed, reactive, ref, useTemplateRef } from "vue";
import { Globe, Trash2, Upload } from "@lucide/vue";
import AppMark from "@/components/ui/AppMark.vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import Select from "@/components/ui/Select.vue";
import Textarea from "@/components/ui/Textarea.vue";
import ScopePicker from "@/components/shell/ScopePicker.vue";
import type { AdminClient } from "./contracts";
import { notify } from "@/lib/feedback";
import { lines } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useAction } from "@/lib/resource";

const props = defineProps<{ client?: AdminClient }>();
const emit = defineEmits<{ saved: [created: { id: string; clientSecret: string | null } | null]; logo: [] }>();
const { busy, run } = useAction();
const current = props.client;
const form = reactive({
  name: current?.name ?? "", clientType: current?.clientType ?? "confidential", description: current?.description ?? "",
  redirectUris: current?.redirectUris.join("\n") ?? "", allowedOrigins: current?.allowedOrigins.join("\n") ?? "",
  postLogoutRedirectUris: current?.postLogoutRedirectUris.join("\n") ?? "", backchannelLogoutUri: current?.backchannelLogoutUri ?? "",
  homepageUrl: current?.homepageUrl ?? "", privacyPolicyUrl: current?.privacyPolicyUrl ?? "", termsUrl: current?.termsUrl ?? "",
});
const scopes = reactive({ value: (current?.scopes ?? ["profile", "email"]).filter((scope) => scope !== "openid") });
// Compared with the saved version, which changes when this form is saved.
const typeChanged = computed(() => props.client && form.clientType !== props.client.clientType);
const types = [{ label: "Servidor, con secreto", value: "confidential" }, { label: "Navegador o móvil, sin secreto", value: "public" }];

// The logo belongs to a client that already exists, so it is uploaded on its own rather than with the form.
const logo = ref(current?.logo ?? null);
const picker = useTemplateRef<HTMLInputElement>("picker");
const changeLogo = (event: Event) => run("logo", async () => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || !current) return;
  const body = new FormData();
  body.set("file", file, file.name);
  const result = await identityApi<{ logo: string | null }>(`/api/admin/clients/${encodeURIComponent(current.id)}/logo`, { method: "POST", body });
  logo.value = result.logo;
  emit("logo");
  notify("Logotipo actualizado");
});
const useSiteIcon = () => run("site-icon", async () => {
  if (!current) return;
  const result = await identityApi<{ logo: string | null }>(`/api/admin/clients/${encodeURIComponent(current.id)}/logo/site`, { method: "POST" });
  logo.value = result.logo;
  emit("logo");
  notify("Icono del sitio guardado");
});
const removeLogo = () => run("logo", async () => {
  if (!current) return;
  await identityApi(`/api/admin/clients/${encodeURIComponent(current.id)}/logo`, { method: "DELETE" });
  logo.value = null;
  emit("logo");
  notify("Logotipo eliminado");
});

const submit = () => run("save", async () => {
  const body = {
    ...form, redirectUris: lines(form.redirectUris), allowedOrigins: lines(form.allowedOrigins),
    postLogoutRedirectUris: lines(form.postLogoutRedirectUris), scopes: ["openid", ...scopes.value],
  };
  if (current) {
    await identityApi(`/api/admin/clients/${encodeURIComponent(current.id)}`, { method: "PATCH", body });
    notify("Aplicación guardada");
    emit("saved", null);
  } else {
    emit("saved", await identityApi("/api/admin/clients", { method: "POST", body }));
    notify(`${form.name} ya puede conectarse`);
  }
});
</script>

<template>
  <form class="form-grid" @submit.prevent="submit">
    <Input id="client-name" v-model="form.name" label="Nombre" hint="Es lo que verá la gente al entrar." maxlength="100" required />
    <Select id="client-type" v-model="form.clientType" label="Dónde se ejecuta" :options="types" />
    <p v-if="typeChanged" class="notice notice--warn">Al cambiar el tipo se cierran los accesos abiertos y cambian las credenciales.</p>
    <Textarea id="client-redirects" v-model="form.redirectUris" class="span" label="Direcciones de retorno" placeholder="https://tu-sitio.com/auth/callback" hint="Una por línea, exactas. HTTPS, salvo en localhost." :rows="2" required />
    <Textarea id="client-origins" v-model="form.allowedOrigins" class="span" label="Orígenes web (opcional)" placeholder="https://tu-sitio.com" hint="Solo si usa el SDK del navegador. Uno por línea." :rows="2" />
    <ScopePicker v-model="scopes.value" legend="Qué puede pedir" />
    <div class="form-section"><h3>Lo que ve la gente</h3><p>Aparece al pedir permiso.</p></div>
    <div v-if="current" class="span photo">
      <AppMark :name="form.name || current.name" :logo="logo" />
      <div class="photo-actions">
        <Button variant="outline" color="secondary" :prefix-icon="Upload" :loading="busy === 'logo'" @click="picker?.click()">{{ logo ? "Cambiar logotipo" : "Subir logotipo" }}</Button>
        <Button variant="outline" color="secondary" :prefix-icon="Globe" :loading="busy === 'site-icon'" :disabled="Boolean(busy)" @click="useSiteIcon">Usar el icono del sitio</Button>
        <Button v-if="logo" variant="outline" color="secondary" :prefix-icon="Trash2" :disabled="Boolean(busy)" @click="removeLogo">Quitar</Button>
        <input ref="picker" class="sr-only" type="file" accept="image/png,image/jpeg,image/webp" tabindex="-1" aria-label="Elegir logotipo" @change="changeLogo" />
      </div>
      <p class="small muted">Al conectar una aplicación copiamos el icono de su web. También puedes subir un PNG, JPG o WebP de hasta 1 MB. Se guarda aquí: la aplicación no puede cambiarlo después.</p>
    </div>
    <p v-else class="notice span">Usaremos el icono de su web. Podrás cambiarlo en cuanto crees la aplicación.</p>
    <Input id="client-description" v-model="form.description" class="span" label="Descripción (opcional)" maxlength="200" />
    <Input id="client-homepage" v-model="form.homepageUrl" label="Página principal (opcional)" placeholder="https://" inputmode="url" />
    <Input id="client-privacy" v-model="form.privacyPolicyUrl" label="Política de privacidad (opcional)" placeholder="https://" inputmode="url" />
    <Input id="client-terms" v-model="form.termsUrl" label="Condiciones de uso (opcional)" placeholder="https://" inputmode="url" />
    <div class="form-section"><h3>Cierre de sesión</h3></div>
    <Textarea id="client-post-logout" v-model="form.postLogoutRedirectUris" class="span" label="A dónde volver al salir (opcional)" hint="Una por línea." :rows="2" />
    <Input id="client-backchannel" v-model="form.backchannelLogoutUri" class="span" label="Dirección de aviso (opcional)" placeholder="https://tu-sitio.com/auth/backchannel-logout" hint="Karmancos avisa aquí cuando alguien cierra sesión, para que tu aplicación también la cierre." inputmode="url" />
    <div class="form-actions"><Button type="submit" :loading="busy === 'save'">{{ client ? "Guardar cambios" : "Crear aplicación" }}</Button></div>
  </form>
</template>
