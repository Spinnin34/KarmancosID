<script setup lang="ts">
import { computed } from "vue";
import { Monitor, Smartphone } from "@lucide/vue";
import Button from "@/components/ui/Button.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { Account } from "./contracts";
import { askToConfirm, notify } from "@/lib/feedback";
import { formatDateTime, formatRelative } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";

interface Session { reference: string; current: boolean; device: string; createdAt: string; lastAccessedAt: string }
defineProps<{ account: Account }>();
defineEmits<{ changed: [account: Account] }>();
const { busy, run } = useAction();
const { data, error, reload } = useResource(() => identityApi<Session[]>("/api/account/sessions"));
const others = computed(() => data.value?.filter((session) => !session.current).length ?? 0);
const isPhone = (device: string) => /android|iphone|ipad/i.test(device);

const close = (session: Session) => run(session.reference, async () => {
  await identityApi(`/api/account/sessions/${session.reference}`, { method: "DELETE" });
  await reload();
  notify("Sesión cerrada");
});
async function closeOthers() {
  if (!await askToConfirm({ title: "¿Cerrar las otras sesiones?", description: "Solo seguirás dentro en este dispositivo.", action: "Cerrar sesiones" })) return;
  await run("others", async () => {
    await identityApi("/api/account/sessions/revoke-others", { method: "POST" });
    await reload();
    notify("Otras sesiones cerradas");
  });
}
</script>

<template>
  <header class="page-head">
    <div><h1>Dispositivos</h1><p>Dónde está abierta tu cuenta ahora mismo.</p></div>
    <Button v-if="others" variant="outline" color="secondary" :loading="busy === 'others'" @click="closeOthers">Cerrar las demás</Button>
  </header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <section class="sheet" aria-label="Sesiones abiertas">
      <TransitionGroup name="row"><div v-for="session in data ?? []" :key="session.reference" class="row">
        <component :is="isPhone(session.device) ? Smartphone : Monitor" class="row-icon" :size="20" aria-hidden="true" />
        <div class="row-main"><strong>{{ session.device || "Dispositivo desconocido" }}</strong><small>{{ session.current ? "Activo ahora" : `Activo ${formatRelative(session.lastAccessedAt)}` }}. Entraste el {{ formatDateTime(session.createdAt) }}.</small></div>
        <span v-if="session.current" class="tag tag--good">Este dispositivo</span>
        <Button v-else variant="outline" color="secondary" :loading="busy === session.reference" @click="close(session)">Cerrar sesión</Button>
      </div></TransitionGroup>
    </section>
  </ResourceState>
</template>
