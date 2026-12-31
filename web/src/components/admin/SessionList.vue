<script setup lang="ts">
import { computed, ref } from "vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { Overview } from "./contracts";
import { adminChange, notify } from "@/lib/feedback";
import { formatDateTime, formatRelative } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";

interface Session { reference: string; email: string; device: string; createdAt: string; lastAccessedAt: string }
defineProps<{ overview: Overview; personId: string }>();
const emit = defineEmits<{ changed: [] }>();
const { busy, run } = useAction();
const { data, error, reload } = useResource(() => identityApi<Session[]>("/api/admin/sessions"));
const query = ref("");
const visible = computed(() => data.value?.filter((session) => `${session.email} ${session.device}`.toLowerCase().includes(query.value.trim().toLowerCase())) ?? []);

const close = (session: Session) => run(session.reference, async () => {
  await adminChange(`/api/admin/sessions/${session.reference}`, { method: "DELETE" });
  await reload();
  emit("changed");
  notify(`Sesión de ${session.email} cerrada`);
});
</script>

<template>
  <header class="page-head"><div><h1>Sesiones</h1><p>Las 100 sesiones con actividad más reciente.</p></div></header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <section class="sheet" aria-label="Sesiones abiertas">
      <div class="toolbar toolbar--top"><Input id="session-search" v-model="query" label="Buscar" placeholder="Correo o dispositivo" /></div>
      <TransitionGroup name="row"><div v-for="session in visible" :key="session.reference" class="row">
        <div class="row-main"><strong>{{ session.email || "Cuenta eliminada" }}</strong><small>{{ session.device || "Dispositivo desconocido" }}. Activa {{ formatRelative(session.lastAccessedAt) }}, abierta el {{ formatDateTime(session.createdAt) }}.</small></div>
        <Button variant="outline" color="secondary" :loading="busy === session.reference" @click="close(session)">Cerrar sesión</Button>
      </div></TransitionGroup>
      <div v-if="!visible.length" class="empty"><p>{{ query ? "Ninguna sesión coincide con la búsqueda." : "No hay sesiones abiertas." }}</p></div>
    </section>
  </ResourceState>
</template>
