<script setup lang="ts">
import { computed, ref } from "vue";
import Button from "@/components/ui/Button.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { AdminApplication, Overview } from "./contracts";
import { adminChange, askToConfirm, notify } from "@/lib/feedback";
import { formatRelative } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";
import { scopeTitle } from "@/lib/scopes";

defineProps<{ overview: Overview; personId: string }>();
const emit = defineEmits<{ changed: [] }>();
const { busy, run } = useAction();
const { data, error, reload } = useResource(() => identityApi<AdminApplication[]>("/api/admin/applications"));
const filter = ref<"PENDING" | "ALL">("PENDING");
const visible = computed(() => data.value?.filter((item) => filter.value === "ALL" || item.status === "PENDING") ?? []);
const statuses = { PENDING: { label: "Sin revisar", tone: "tag--warn" }, APPROVED: { label: "Aprobada", tone: "tag--good" }, REJECTED: { label: "Rechazada", tone: "tag--bad" } };

async function review(item: AdminApplication, status: "APPROVED" | "REJECTED") {
  const approve = status === "APPROVED";
  if (!await askToConfirm({
    title: approve ? `¿Aprobar ${item.name}?` : `¿Rechazar ${item.name}?`,
    description: approve ? "Se crea la aplicación con estas direcciones y permisos. Podrá usarse al momento." : "No podrá conectarse. Quien la pidió lo verá en su cuenta.",
    action: approve ? "Aprobar" : "Rechazar",
  })) return;
  await run(`${item.id}-${status}`, async () => {
    await adminChange(`/api/admin/applications/${encodeURIComponent(item.id)}`, { method: "PATCH", body: { status } });
    await reload();
    emit("changed");
    notify(approve ? `${item.name} ya está activa. Sus credenciales están en Aplicaciones.` : "Solicitud rechazada");
  });
}
</script>

<template>
  <header class="page-head">
    <div><h1>Solicitudes</h1><p>Comprueba que el dominio es de quien lo pide antes de aprobar.</p></div>
    <div class="filter" role="group" aria-label="Mostrar">
      <button type="button" :aria-pressed="filter === 'PENDING'" @click="filter = 'PENDING'">Sin revisar</button>
      <button type="button" :aria-pressed="filter === 'ALL'" @click="filter = 'ALL'">Todas</button>
    </div>
  </header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <div class="stack">
      <article v-for="item in visible" :key="item.id" class="sheet">
        <div class="sheet-head">
          <div><h2>{{ item.name }}</h2><p>{{ item.contactEmail }}, {{ formatRelative(item.submittedAt) }}</p></div>
          <span class="tag" :class="statuses[item.status].tone">{{ statuses[item.status].label }}</span>
        </div>
        <div class="sheet-body stack">
          <p>{{ item.description }}</p>
          <dl class="facts">
            <div><dt>Tipo</dt><dd>{{ item.clientType === "public" ? "Navegador o móvil, sin secreto" : "Servidor, con secreto" }}</dd></div>
            <div><dt>Permisos</dt><dd>{{ item.scopes.filter((scope) => scope !== "openid").map(scopeTitle).join(", ") || "Solo identidad" }}</dd></div>
            <div class="span"><dt>Direcciones de retorno</dt><dd v-for="uri in item.redirectUris" :key="uri"><code>{{ uri }}</code></dd></div>
            <div v-if="item.postLogoutRedirectUris.length" class="span"><dt>Al cerrar sesión</dt><dd v-for="uri in item.postLogoutRedirectUris" :key="uri"><code>{{ uri }}</code></dd></div>
            <div v-if="item.backchannelLogoutUri" class="span"><dt>Aviso de cierre de sesión</dt><dd><code>{{ item.backchannelLogoutUri }}</code></dd></div>
          </dl>
          <div v-if="item.status === 'PENDING'" class="photo-actions">
            <Button :loading="busy === `${item.id}-APPROVED`" @click="review(item, 'APPROVED')">Aprobar</Button>
            <Button variant="outline" color="secondary" :loading="busy === `${item.id}-REJECTED`" @click="review(item, 'REJECTED')">Rechazar</Button>
          </div>
        </div>
      </article>
      <div v-if="!visible.length" class="sheet"><div class="empty"><strong>No hay solicitudes {{ filter === "PENDING" ? "sin revisar" : "" }}</strong><p>Llegan desde la página para desarrolladores.</p></div></div>
    </div>
  </ResourceState>
</template>
