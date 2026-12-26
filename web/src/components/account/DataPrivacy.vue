<script setup lang="ts">
import { ref } from "vue";
import { Database, Download, Trash2 } from "@lucide/vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import Modal from "@/components/ui/Modal.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { Account } from "./contracts";
import { askToConfirm, notify, withIdentityCheck } from "@/lib/feedback";
import { downloadFile, formatRelative } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";

interface Entry { id: string; app: string; key: string; label: string; value: unknown; bytes: number; shared: boolean; blocked: boolean; updatedAt: string }
const props = defineProps<{ account: Account }>();
defineEmits<{ changed: [account: Account] }>();
const { busy, run } = useAction();
const { data, error, reload } = useResource(() => identityApi<Entry[]>("/api/account/data"));
const open = ref("");
const deleting = ref(false);
const confirmation = ref("");

const size = (bytes: number) => bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toLocaleString("es-ES", { maximumFractionDigits: 1 })} KB`;
const printed = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value, null, 2);
const access = (entry: Entry) => !entry.shared ? `Solo lo lee ${entry.app}` : entry.blocked ? "Dejaste de compartirlo" : "Lo pueden leer otras apps con tu permiso";

const toggleSharing = (entry: Entry) => run(entry.id, async () => {
  await identityApi(`/api/account/data/${entry.id}`, { method: "PATCH", body: { blocked: !entry.blocked } });
  await reload();
});
async function remove(entry: Entry) {
  if (!await askToConfirm({ title: `¿Borrar «${entry.label || entry.key}»?`, description: `${entry.app} perderá este dato. No se puede deshacer.`, action: "Borrar dato" })) return;
  await run(entry.id, async () => {
    await identityApi(`/api/account/data/${entry.id}`, { method: "DELETE" });
    await reload();
    notify("Dato borrado");
  });
}

const exportData = () => run("export", async () => {
  const copy = await withIdentityCheck(() => identityApi<unknown>("/api/account/export", { method: "POST" }));
  if (copy) downloadFile("karmancos-id.json", JSON.stringify(copy, null, 2), "application/json");
});
const deleteAccount = () => run("delete", async () => {
  const done = await withIdentityCheck(() => identityApi("/api/account", { method: "DELETE", body: { confirmation: confirmation.value } }).then(() => true));
  if (done) location.assign("/");
});
</script>

<template>
  <header class="page-head"><div><h1>Datos y privacidad</h1><p>Lo que las aplicaciones han guardado en tu cuenta. Tú decides si se comparte y cuándo se borra.</p></div></header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <div class="stack">
      <section class="sheet" aria-label="Datos guardados por aplicaciones">
        <TransitionGroup name="row"><div v-for="entry in data ?? []" :key="entry.id" class="row row--stack">
          <Database class="row-icon" :size="20" aria-hidden="true" />
          <div class="row-main"><strong>{{ entry.label || entry.key }}</strong><small>{{ entry.app }}, {{ size(entry.bytes) }}, {{ formatRelative(entry.updatedAt) }}</small><small>{{ access(entry) }}</small></div>
          <div class="row-actions">
            <Button variant="outline" color="secondary" :aria-expanded="open === entry.id" @click="open = open === entry.id ? '' : entry.id">{{ open === entry.id ? "Ocultar" : "Ver" }}</Button>
            <Button v-if="entry.shared" variant="outline" color="secondary" :disabled="Boolean(busy)" @click="toggleSharing(entry)">{{ entry.blocked ? "Volver a compartir" : "Dejar de compartir" }}</Button>
            <button class="icon-button" type="button" :aria-label="`Borrar ${entry.label || entry.key}`" :disabled="Boolean(busy)" @click="remove(entry)"><Trash2 :size="17" aria-hidden="true" /></button>
          </div>
          <div v-if="open === entry.id" class="row-detail"><pre class="data-value" tabindex="0">{{ printed(entry.value) }}</pre></div>
        </div></TransitionGroup>
        <div v-if="data && !data.length" class="empty"><strong>Ninguna aplicación ha guardado datos</strong><p>Si un servicio guarda algo en tu cuenta, podrás verlo, dejar de compartirlo o borrarlo aquí.</p></div>
      </section>

      <section class="sheet" aria-labelledby="copy-title">
        <div class="sheet-head"><h2 id="copy-title">Tu cuenta</h2></div>
        <div class="row">
          <Download class="row-icon" :size="20" aria-hidden="true" />
          <div class="row-main"><strong>Descargar una copia</strong><small>Tu perfil, aplicaciones, datos guardados y actividad, en un archivo JSON.</small></div>
          <Button variant="outline" color="secondary" :loading="busy === 'export'" @click="exportData">Descargar</Button>
        </div>
        <div class="row">
          <Trash2 class="row-icon" :size="20" aria-hidden="true" />
          <div class="row-main"><strong>Eliminar la cuenta</strong><small>{{ account.role === "ADMIN" ? "Antes tienen que retirarte el rol de administración." : "Borra tu perfil y todo lo que hay en esta página." }}</small></div>
          <Button v-if="account.role !== 'ADMIN'" variant="outline" color="destructive" class="danger" @click="deleting = true">Eliminar</Button>
        </div>
      </section>
    </div>
  </ResourceState>
  <Modal id="delete-account" v-model="deleting" title="Eliminar tu cuenta" description="No se puede deshacer. Perderás el acceso a todos los servicios en los que entras con ella." size="sm" close-label="Cancelar">
    <form class="auth-form" @submit.prevent="deleteAccount">
      <Input id="delete-confirmation" v-model="confirmation" :label="`Escribe ${props.account.username} para confirmar`" autocomplete="off" autocapitalize="none" spellcheck="false" required />
      <Button class="wide" type="submit" :loading="busy === 'delete'" :disabled="confirmation.trim().toLowerCase() !== props.account.username">Eliminar cuenta para siempre</Button>
    </form>
  </Modal>
</template>
