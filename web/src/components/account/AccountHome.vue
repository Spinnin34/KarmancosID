<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { Blocks, CodeXml, Database, House, MonitorSmartphone, ShieldCheck, UserRound } from "@lucide/vue";
import AppShell, { type ShellSection } from "@/components/shell/AppShell.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import AccountOverview from "./AccountOverview.vue";
import ConnectedApps from "./ConnectedApps.vue";
import DataPrivacy from "./DataPrivacy.vue";
import OpenDevices from "./OpenDevices.vue";
import OwnIntegrations from "./OwnIntegrations.vue";
import PersonalInfo from "./PersonalInfo.vue";
import SecuritySettings from "./SecuritySettings.vue";
import type { Account } from "./contracts";
import { errorText } from "@/lib/format";
import { IdentityApiError, identityApi } from "@/lib/identity-api";

const account = ref<Account | null>(null);
const error = ref("");
const section = ref("home");
const sections: ShellSection[] = [
  { id: "home", label: "Inicio", icon: House },
  { id: "personal", label: "Información personal", icon: UserRound },
  { id: "security", label: "Seguridad", icon: ShieldCheck },
  { id: "devices", label: "Dispositivos", icon: MonitorSmartphone },
  { id: "apps", label: "Aplicaciones", icon: Blocks },
  { id: "data", label: "Datos y privacidad", icon: Database },
  { id: "integrations", label: "Mis integraciones", icon: CodeXml },
];
const aliases = { profile: "personal", sessions: "devices" };
const views = { home: AccountOverview, personal: PersonalInfo, security: SecuritySettings, devices: OpenDevices, apps: ConnectedApps, data: DataPrivacy, integrations: OwnIntegrations };
const view = computed(() => views[section.value as keyof typeof views] ?? AccountOverview);

async function load() {
  error.value = "";
  try { account.value = await identityApi<Account>("/api/auth/me"); }
  catch (cause) {
    if (cause instanceof IdentityApiError && cause.status === 401) { location.replace("/"); return; }
    error.value = errorText(cause, "No se pudo abrir tu cuenta.");
  }
}
onMounted(load);
</script>

<template>
  <AppShell v-model="section" label="Tu cuenta" :sections="sections" :aliases="aliases" :person="account" :link="account?.role === 'ADMIN' ? { href: '/admin', label: 'Administración' } : undefined">
    <ResourceState :ready="Boolean(account)" :error="error" @retry="load">
      <component :is="view" v-if="account" :key="section" :account="account" @changed="account = $event" />
    </ResourceState>
  </AppShell>
</template>
