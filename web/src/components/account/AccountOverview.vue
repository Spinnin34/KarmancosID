<script setup lang="ts">
import { computed } from "vue";
import { ArrowUpRight, Check, ChevronRight, MonitorSmartphone, Plus } from "@lucide/vue";
import Avatar from "@/components/ui/Avatar.vue";
import AppMark from "@/components/ui/AppMark.vue";
import Button from "@/components/ui/Button.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { Account, AccountEvent, ConnectedApp, SecuritySummary } from "./contracts";
import { activityLabel } from "@/lib/activity";
import { askToConfirm, notify } from "@/lib/feedback";
import { formatDate, formatRelative } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";

const props = defineProps<{ account: Account }>();
defineEmits<{ changed: [account: Account] }>();
const { busy, run } = useAction();
const { data, error, reload } = useResource(async () => {
  const [security, apps, activity] = await Promise.all([
    identityApi<SecuritySummary>("/api/account/security"), identityApi<ConnectedApp[]>("/api/account/apps"), identityApi<AccountEvent[]>("/api/account/activity"),
  ]);
  const recent = (app: ConnectedApp) => app.lastUsedAt ?? app.connectedAt ?? "";
  return { security, activity, apps: [...apps].sort((a, b) => recent(b).localeCompare(recent(a))) };
});

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const checks = computed(() => {
  const value = data.value?.security;
  if (!value) return [];
  return [
    value.mfaEnabled
      ? { done: value.recoveryCodesLeft > 2, title: "Verificación en dos pasos", detail: `${value.recoveryCodesLeft > 2 ? "Tienes" : "Genera otros: te quedan"} ${plural(value.recoveryCodesLeft, "código de respaldo", "códigos de respaldo")}`, href: "#security/factor-title" }
      : { done: false, title: "Activa la verificación en dos pasos", detail: "Además de la contraseña, hará falta tu teléfono para entrar.", href: "#security/factor-title" },
    value.passkeys
      ? { done: true, title: "Llave de acceso", detail: plural(value.passkeys, "llave guardada", "llaves guardadas"), href: "#security/passkeys-title" }
      : { done: false, title: "Crea una llave de acceso", detail: "Entra con tu huella, tu cara o el PIN, sin escribir la contraseña.", href: "#security/passkeys-title" },
    { done: true, title: "Contraseña", detail: `Última vez que la cambiaste: ${formatRelative(value.passwordChangedAt)}`, href: "#security/password-title" },
  ].sort((a, b) => Number(a.done) - Number(b.done));
});
const done = computed(() => checks.value.filter((check) => check.done).length);
/** The bars only mean something next to the count, so the count is always written out. */
const protection = computed(() => `${done.value} de ${checks.value.length} medidas activas`);
const missing = computed(() => {
  const details = props.account.details;
  return [!props.account.picture && "una foto", !details.phone && "tu teléfono", !details.address && "tu dirección"].filter((item): item is string => Boolean(item));
});
const missingText = computed(() => missing.value.length > 1 ? `${missing.value.slice(0, -1).join(", ")} o ${missing.value.at(-1)}` : missing.value[0]);

const recognise = (id: string) => run(id, async () => {
  await identityApi(`/api/account/alerts/${id}`, { method: "DELETE" });
  await reload();
});
async function reject(alert: SecuritySummary["alerts"][number]) {
  if (!await askToConfirm({ title: "¿No eras tú?", description: "Cerraremos la sesión en todos los demás dispositivos. Después, cambia la contraseña.", action: "Cerrar las demás sesiones" })) return;
  const finished = await run(alert.id, async () => {
    await identityApi("/api/account/sessions/revoke-others", { method: "POST" });
    await identityApi(`/api/account/alerts/${alert.id}`, { method: "DELETE" });
  });
  if (!finished) return;
  notify("Sesiones cerradas. Ahora cambia la contraseña.");
  location.hash = "security/password-title";
}
</script>

<template>
  <header class="identity">
    <Avatar :src="account.picture ?? undefined" :label="account.displayName" size="xl" />
    <div><h1>{{ account.displayName }}</h1><p>{{ account.email }}</p></div>
  </header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <div v-if="data" class="stack">
      <section v-for="alert in data.security.alerts" :key="alert.id" class="alert" :aria-label="`Entrada nueva desde ${alert.device}`">
        <div><h2>Entrada nueva desde {{ alert.device }}</h2><p>Fue {{ formatRelative(alert.occurredAt) }}, desde un tipo de dispositivo que no habías usado antes. ¿Eras tú?</p></div>
        <div class="row-actions">
          <Button class="on-red" variant="outline" color="secondary" :disabled="Boolean(busy)" @click="reject(alert)">No era yo</Button>
          <Button class="on-red on-red--solid" :loading="busy === alert.id" @click="recognise(alert.id)">Era yo</Button>
        </div>
      </section>

      <div class="home">
        <div class="stack">
          <section class="sheet" aria-labelledby="protection-title">
            <div class="sheet-head">
              <div><h2 id="protection-title">Protección de tu cuenta</h2><p>{{ done === checks.length ? "Está todo en orden." : "Revisa las que te faltan." }}</p></div>
              <p class="meter"><span>{{ protection }}</span><span class="meter-bars" aria-hidden="true"><i v-for="(check, index) in checks" :key="check.title" :class="{ on: index < done }" /></span></p>
            </div>
            <a v-for="check in checks" :key="check.title" class="row row-link" :href="check.href">
              <span class="status-dot" :class="{ 'status-dot--todo': !check.done }"><Check v-if="check.done" :size="18" aria-label="Activa" /><Plus v-else :size="18" aria-label="Pendiente" /></span>
              <div class="row-main"><strong>{{ check.title }}</strong><small>{{ check.detail }}</small></div>
              <ChevronRight class="row-icon" :size="18" aria-hidden="true" />
            </a>
            <a class="row row-link" href="#devices">
              <span class="status-dot status-dot--plain"><MonitorSmartphone :size="18" aria-hidden="true" /></span>
              <div class="row-main"><strong>{{ plural(data.security.sessions, "dispositivo conectado", "dispositivos conectados") }}</strong><small>Comprueba que los reconoces todos.</small></div>
              <ChevronRight class="row-icon" :size="18" aria-hidden="true" />
            </a>
          </section>
          <section class="sheet" aria-labelledby="launcher-title">
            <div class="sheet-head"><h2 id="launcher-title">Tus aplicaciones</h2><a v-if="data.apps.length" class="small" href="#apps">Gestionar permisos</a></div>
            <ul v-if="data.apps.length" class="launcher">
              <li v-for="app in data.apps.slice(0, 6)" :key="app.id">
                <component :is="app.url ? 'a' : 'div'" v-bind="app.url ? { href: app.url, target: '_blank', rel: 'noopener noreferrer' } : {}">
                  <AppMark :name="app.name" :logo="app.logo" aria-hidden="true" /><span>{{ app.name }}</span><ArrowUpRight v-if="app.url" :size="16" aria-label="Se abre en otra pestaña" />
                </component>
              </li>
            </ul>
            <div v-else class="empty"><p>Cuando entres en un servicio con tu cuenta Karmancos, podrás abrirlo desde aquí.</p></div>
          </section>
        </div>

        <div class="stack">
          <section class="sheet" aria-labelledby="latest-title">
            <div class="sheet-head"><h2 id="latest-title">Lo último</h2><a v-if="data.activity.length" class="small" href="#activity">Ver todo</a></div>
            <div v-for="event in data.activity.slice(0, 5)" :key="event.id" class="row row--slim">
              <div class="row-main"><strong>{{ activityLabel(event.action) }}</strong><small>{{ [event.subject, event.device].filter(Boolean).join(", ") }}</small></div>
              <time class="small muted" :datetime="event.occurredAt">{{ formatRelative(event.occurredAt) }}</time>
            </div>
            <div v-if="!data.activity.length" class="empty"><p>Aquí verás tus entradas y los cambios que hagas.</p></div>
          </section>
        </div>

          <a v-if="missing.length" class="sheet row row-link row--alone home-wide" href="#personal">
            <div class="row-main"><strong>Completa tu perfil</strong><small>Añade {{ missingText }} y no tendrás que repetirlo en cada servicio. Tú decides quién lo ve.</small></div>
            <ChevronRight class="row-icon" :size="18" aria-hidden="true" />
          </a>
      </div>
    </div>
    <p class="page-note">Cuenta creada el {{ formatDate(account.createdAt) }}</p>
  </ResourceState>
</template>
