<script setup lang="ts">
import { computed, ref } from "vue";
import { ArrowUpRight } from "@lucide/vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { Account, ConnectedApp } from "./contracts";
import { askToConfirm, notify } from "@/lib/feedback";
import { formatDate, formatRelative } from "@/lib/format";
import AppMark from "@/components/ui/AppMark.vue";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";
import { scopeInfo, scopeTitle } from "@/lib/scopes";

defineProps<{ account: Account }>();
defineEmits<{ changed: [account: Account] }>();
const { busy, run } = useAction();
const { data, error, reload } = useResource(() => identityApi<ConnectedApp[]>("/api/account/apps"));
const open = ref("");
const chosen = ref<string[]>([]);
const query = ref("");
const visible = computed(() => (data.value ?? []).filter((app) => `${app.name} ${app.domain}`.toLowerCase().includes(query.value.trim().toLowerCase())));

const optional = (scopes: string[]) => scopes.filter((scope) => scope !== "openid");
const asked = (app: ConnectedApp) => Object.keys(scopeInfo).filter((scope) => scope !== "openid" && [...app.scopes, ...app.declined].includes(scope));
const unchanged = (app: ConnectedApp) => chosen.value.length === optional(app.scopes).length && optional(app.scopes).every((scope) => chosen.value.includes(scope));
const used = (app: ConnectedApp) => app.lastUsedAt ? `entraste ${formatRelative(app.lastUsedAt)}` : app.connectedAt ? `conectada el ${formatDate(app.connectedAt)}` : "";

function toggle(app: ConnectedApp) {
  open.value = open.value === app.id ? "" : app.id;
  chosen.value = optional(app.scopes);
}
const save = (app: ConnectedApp) => run(app.id, async () => {
  const removed = optional(app.scopes).some((scope) => !chosen.value.includes(scope));
  await identityApi(`/api/account/apps/${encodeURIComponent(app.id)}`, { method: "PATCH", body: { scopes: chosen.value } });
  await reload();
  open.value = "";
  notify(removed ? `Permisos guardados. ${app.name} te pedirá entrar otra vez.` : "Permisos guardados. Se aplican la próxima vez que entres.");
});
async function disconnect(app: ConnectedApp) {
  if (!await askToConfirm({ title: `¿Desconectar ${app.name}?`, description: "Dejará de ver tus datos y tendrás que darle permiso otra vez para entrar. Lo que guardó en tu cuenta sigue en Datos y privacidad.", action: "Desconectar" })) return;
  await run(app.id, async () => {
    await identityApi(`/api/account/apps/${encodeURIComponent(app.id)}`, { method: "DELETE" });
    await reload();
    notify(`${app.name} ya no tiene acceso`);
  });
}
</script>

<template>
  <header class="page-head"><div><h1>Aplicaciones</h1><p>Servicios en los que entras con Karmancos. Decide qué ve cada uno.</p></div></header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <section class="sheet" aria-label="Aplicaciones conectadas">
      <div v-if="data && data.length > 5" class="toolbar toolbar--top"><Input id="app-search" v-model="query" label="Buscar aplicación" type="search" /></div>
      <TransitionGroup name="row"><div v-for="app in visible" :key="app.id" class="row row--stack">
        <AppMark :name="app.name" :logo="app.logo" aria-hidden="true" />
        <div class="row-main">
          <strong>{{ app.name }}</strong>
          <small>{{ [app.domain, used(app)].filter(Boolean).join(", ") }}</small>
          <small>{{ optional(app.scopes).length ? `Ve: ${optional(app.scopes).map(scopeTitle).join(", ").toLowerCase()}` : "Solo sabe que eres tú" }}</small>
        </div>
        <div class="row-actions">
          <a v-if="app.url" class="icon-button" :href="app.url" target="_blank" rel="noopener noreferrer" :aria-label="`Abrir ${app.name} en otra pestaña`"><ArrowUpRight :size="19" aria-hidden="true" /></a>
          <Button variant="outline" color="secondary" :aria-expanded="open === app.id" :aria-label="`Gestionar ${app.name}`" @click="toggle(app)">{{ open === app.id ? "Cerrar" : "Gestionar" }}</Button>
        </div>
        <form v-if="open === app.id" class="row-detail" @submit.prevent="save(app)">
          <div v-if="asked(app).length" class="scope-list" role="group" :aria-label="`Permisos de ${app.name}`">
            <label v-for="scope in asked(app)" :key="scope" class="scope">
              <component :is="scopeInfo[scope]?.icon" :size="20" aria-hidden="true" />
              <div><strong>{{ scopeInfo[scope]?.title }}</strong><small>{{ scopeInfo[scope]?.description }}</small></div>
              <input v-model="chosen" type="checkbox" :value="scope" />
            </label>
          </div>
          <p v-else class="muted small">Esta aplicación no ha pedido ningún dato tuyo.</p>
          <div class="form-actions">
            <Button variant="outline" color="destructive" class="danger" :disabled="Boolean(busy)" @click="disconnect(app)">Desconectar</Button>
            <Button v-if="asked(app).length" type="submit" :disabled="unchanged(app)" :loading="busy === app.id">Guardar permisos</Button>
          </div>
        </form>
      </div></TransitionGroup>
      <div v-if="data && !data.length" class="empty"><strong>No hay aplicaciones conectadas</strong><p>Aparecerán aquí cuando entres en un servicio con tu cuenta Karmancos.</p></div>
      <div v-else-if="!visible.length" class="empty"><p>Ninguna aplicación se llama así.</p></div>
    </section>
  </ResourceState>
</template>
