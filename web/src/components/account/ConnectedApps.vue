<script setup lang="ts">
import Button from "@/components/ui/Button.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { Account } from "./contracts";
import { askToConfirm, notify } from "@/lib/feedback";
import { formatDate } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";
import { scopeTitle } from "@/lib/scopes";

interface App { id: string; name: string; domain: string; homepageUrl: string; connectedAt: string | null; scopes: string[] }
defineProps<{ account: Account }>();
defineEmits<{ changed: [account: Account] }>();
const { busy, run } = useAction();
const { data, error, reload } = useResource(() => identityApi<App[]>("/api/account/apps"));

async function disconnect(app: App) {
  if (!await askToConfirm({ title: `¿Desconectar ${app.name}?`, description: "Dejará de ver tus datos y tendrás que darle permiso otra vez para entrar. Lo que guardó en tu cuenta sigue en Datos y privacidad.", action: "Desconectar" })) return;
  await run(app.id, async () => {
    await identityApi(`/api/account/apps/${encodeURIComponent(app.id)}`, { method: "DELETE" });
    await reload();
    notify(`${app.name} ya no tiene acceso`);
  });
}
</script>

<template>
  <header class="page-head"><div><h1>Aplicaciones</h1><p>Servicios en los que entras con Karmancos y lo que puede ver cada uno.</p></div></header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <section class="sheet" aria-label="Aplicaciones conectadas">
      <div v-for="app in data" :key="app.id" class="row">
        <span class="monogram" aria-hidden="true">{{ app.name.charAt(0) }}</span>
        <div class="row-main">
          <strong>{{ app.name }}</strong>
          <small><a v-if="app.homepageUrl" :href="app.homepageUrl" target="_blank" rel="noopener noreferrer">{{ app.domain }}</a><template v-else>{{ app.domain }}</template><template v-if="app.connectedAt">, desde el {{ formatDate(app.connectedAt) }}</template></small>
          <small>{{ app.scopes.filter((scope) => scope !== "openid").map(scopeTitle).join(" · ") || "Solo sabe que eres tú" }}</small>
        </div>
        <Button variant="outline" color="secondary" :loading="busy === app.id" @click="disconnect(app)">Desconectar</Button>
      </div>
      <div v-if="data && !data.length" class="empty"><strong>No hay aplicaciones conectadas</strong><p>Aparecerán aquí cuando entres en un servicio con tu cuenta Karmancos.</p></div>
    </section>
  </ResourceState>
</template>
