<script setup lang="ts">
import { computed, ref } from "vue";
import { Blocks, LogIn, Settings2 } from "@lucide/vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { Account, AccountEvent } from "./contracts";
import { activityLabel } from "@/lib/activity";
import { formatDate, formatDateTime } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useResource } from "@/lib/resource";

type Kind = "access" | "changes" | "apps";
defineProps<{ account: Account }>();
defineEmits<{ changed: [account: Account] }>();
const { data, error, reload } = useResource(() => identityApi<AccountEvent[]>("/api/account/activity"));
const filter = ref<Kind | "all">("all");
const filters = [{ id: "all", label: "Todo" }, { id: "access", label: "Entradas" }, { id: "changes", label: "Cambios" }, { id: "apps", label: "Aplicaciones" }] as const;
const icons = { access: LogIn, changes: Settings2, apps: Blocks };

const kind = (action: string): Kind => action.startsWith("consent.") ? "apps"
  : /signed_(in|out)|^sessions?\.|recovery_code_used/.test(action) ? "access" : "changes";
const days = computed(() => {
  const found = new Map<string, AccountEvent[]>();
  for (const event of data.value ?? []) {
    if (filter.value !== "all" && kind(event.action) !== filter.value) continue;
    const day = formatDate(event.occurredAt);
    found.set(day, [...found.get(day) ?? [], event]);
  }
  return [...found];
});
const hour = (value: string) => new Date(value).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
</script>

<template>
  <header class="page-head"><div><h1>Actividad</h1><p>Tus entradas y los cambios en la cuenta. Si no reconoces algo, <a href="#security/password-title">cambia la contraseña</a>.</p></div></header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <div class="stack">
      <div class="filter" role="group" aria-label="Mostrar">
        <button v-for="item in filters" :key="item.id" type="button" :aria-pressed="filter === item.id" @click="filter = item.id">{{ item.label }}</button>
      </div>
      <section v-for="[day, events] in days" :key="day" class="sheet" :aria-label="day">
        <div class="sheet-head"><h2>{{ day }}</h2></div>
        <div v-for="event in events" :key="event.id" class="row row--slim">
          <component :is="icons[kind(event.action)]" class="row-icon" :size="19" aria-hidden="true" />
          <div class="row-main"><strong>{{ activityLabel(event.action) }}</strong><small>{{ [event.subject, event.device].filter(Boolean).join(", ") }}</small></div>
          <span v-if="event.newDevice" class="tag tag--brand">Dispositivo nuevo</span>
          <time class="small muted" :datetime="event.occurredAt" :title="formatDateTime(event.occurredAt)">{{ hour(event.occurredAt) }}</time>
        </div>
      </section>
      <section v-if="!days.length" class="sheet"><div class="empty"><strong>Nada por aquí</strong><p>{{ filter === "all" ? "Verás tus entradas y los cambios de seguridad." : "No hay actividad de este tipo." }}</p></div></section>
    </div>
  </ResourceState>
</template>
