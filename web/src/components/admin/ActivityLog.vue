<script setup lang="ts">
import { ref } from "vue";
import Button from "@/components/ui/Button.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import EventRow from "./EventRow.vue";
import type { AuditEvent, Overview } from "./contracts";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";

defineProps<{ overview: Overview; personId: string }>();
defineEmits<{ changed: [] }>();
const PAGE = 50;
const { busy, run } = useAction();
const more = ref(false);
const { data, error, reload } = useResource(async () => {
  const page = await identityApi<AuditEvent[]>("/api/admin/activity");
  more.value = page.length === PAGE;
  return page;
});
const older = () => run("older", async () => {
  const last = data.value?.at(-1);
  if (!last) return;
  const page = await identityApi<AuditEvent[]>(`/api/admin/activity?before=${encodeURIComponent(last.occurredAt)}`);
  data.value = [...(data.value ?? []), ...page];
  more.value = page.length === PAGE;
});
</script>

<template>
  <header class="page-head"><div><h1>Actividad</h1><p>Quién hizo cada cambio y cuándo. Nunca se guardan contraseñas ni secretos.</p></div></header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <section class="sheet" aria-label="Registro de actividad">
      <EventRow v-for="event in data" :key="event.id" :event="event" />
      <div v-if="data && !data.length" class="empty"><p>Todavía no hay actividad.</p></div>
      <div v-if="more" class="row row--slim"><Button variant="outline" color="secondary" :loading="busy === 'older'" @click="older">Cargar más</Button></div>
    </section>
  </ResourceState>
</template>
