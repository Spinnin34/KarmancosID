<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { AppWindow, Gauge, History, Inbox, MonitorSmartphone, Users } from "@lucide/vue";
import AppShell from "@/components/shell/AppShell.vue";
import type { ShellSection } from "@/components/shell/contracts";
import ResourceState from "@/components/shell/ResourceState.vue";
import ActivityLog from "./ActivityLog.vue";
import ApplicationReview from "./ApplicationReview.vue";
import ClientDirectory from "./ClientDirectory.vue";
import ConsoleOverview from "./ConsoleOverview.vue";
import SessionList from "./SessionList.vue";
import UserDirectory from "./UserDirectory.vue";
import type { Overview } from "./contracts";
import { errorText } from "@/lib/format";
import { IdentityApiError, identityApi } from "@/lib/identity-api";

interface Person { id: string; displayName: string; picture: string | null; role: string }
const person = ref<Person | null>(null);
const overview = ref<Overview | null>(null);
const error = ref("");
const section = ref("overview");
const sections = computed<ShellSection[]>(() => [
  { id: "overview", label: "Resumen", icon: Gauge, tab: "Resumen" },
  { id: "applications", label: "Solicitudes", icon: Inbox, group: "Gestión", tab: "Solicitudes", count: overview.value?.pendingApplications },
  { id: "clients", label: "Aplicaciones", icon: AppWindow, group: "Gestión", tab: "Apps" },
  { id: "users", label: "Cuentas", icon: Users, group: "Gestión", tab: "Cuentas" },
  { id: "sessions", label: "Sesiones", icon: MonitorSmartphone, group: "Registro" },
  { id: "activity", label: "Actividad", icon: History, group: "Registro" },
]);
const views = { overview: ConsoleOverview, applications: ApplicationReview, clients: ClientDirectory, users: UserDirectory, sessions: SessionList, activity: ActivityLog };
const view = computed(() => views[section.value as keyof typeof views] ?? ConsoleOverview);

async function load() {
  error.value = "";
  try {
    const me = await identityApi<Person>("/api/auth/me");
    if (me.role !== "ADMIN") { location.replace("/cuenta"); return; }
    overview.value = await identityApi<Overview>("/api/admin/overview");
    person.value = me;
  } catch (cause) {
    if (cause instanceof IdentityApiError && cause.status === 401) { location.replace("/"); return; }
    error.value = errorText(cause, "No se pudo abrir la administración.");
  }
}
onMounted(load);
</script>

<template>
  <AppShell v-model="section" label="Administración" search-label="Buscar en administración" :sections="sections" :person="person" :link="{ href: '/cuenta', label: 'Mi cuenta' }" wide>
    <ResourceState :ready="Boolean(person && overview)" :error="error" @retry="load">
      <component :is="view" v-if="person && overview" :key="section" :overview="overview" :person-id="person.id" @changed="load" />
    </ResourceState>
  </AppShell>
</template>
