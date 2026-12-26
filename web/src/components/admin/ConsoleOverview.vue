<script setup lang="ts">
import { computed } from "vue";
import Button from "@/components/ui/Button.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import CountUp from "@/components/ui/CountUp.vue";
import EventRow from "./EventRow.vue";
import type { AuditEvent, Overview } from "./contracts";
import { identityApi } from "@/lib/identity-api";
import { useResource } from "@/lib/resource";

const props = defineProps<{ overview: Overview; personId: string }>();
defineEmits<{ changed: [] }>();
const { data, error, reload } = useResource(() => identityApi<AuditEvent[]>("/api/admin/activity"));
const share = (count: number) => props.overview.accounts ? Math.round((count / props.overview.accounts) * 100) : 0;
const figures = computed(() => [
  { label: "Cuentas", value: props.overview.accounts },
  { label: "Aplicaciones", value: props.overview.clients },
  { label: "Sesiones abiertas", value: props.overview.activeSessions },
  { label: "Usan llave de acceso", value: share(props.overview.passkeyAccounts), unit: " %" },
  { label: "Con dos pasos", value: share(props.overview.secondFactorAccounts), unit: " %" },
]);
const go = (hash: string) => { location.hash = hash; };
</script>

<template>
  <header class="page-head"><div><h1>Resumen</h1></div></header>
  <div class="stack">
    <p v-if="overview.pendingApplications" class="notice notice--warn notice--action">
      <span>{{ overview.pendingApplications === 1 ? "Hay una solicitud" : `Hay ${overview.pendingApplications} solicitudes` }} para conectar aplicaciones sin revisar.</span>
      <Button variant="outline" color="secondary" @click="go('applications')">Revisar</Button>
    </p>
    <dl class="figures"><div v-for="figure in figures" :key="figure.label"><dt>{{ figure.label }}</dt><dd><CountUp :value="figure.value" :unit="figure.unit" /></dd></div></dl>
    <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
      <section class="sheet" aria-labelledby="recent-title">
        <div class="sheet-head"><h2 id="recent-title">Lo último</h2><a class="small" href="#activity">Ver toda la actividad</a></div>
        <EventRow v-for="event in data?.slice(0, 8)" :key="event.id" :event="event" />
        <div v-if="data && !data.length" class="empty"><p>Los cambios en cuentas y aplicaciones aparecerán aquí.</p></div>
      </section>
    </ResourceState>
  </div>
</template>
