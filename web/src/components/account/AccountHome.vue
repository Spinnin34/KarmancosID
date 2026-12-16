<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { Blocks, CodeXml, Database, Download, History, House, ImageIcon, KeyRound, LockKeyhole, MapPin, MonitorSmartphone, ShieldCheck, Smartphone, Trash2, UserRound } from "@lucide/vue";
import AppShell from "@/components/shell/AppShell.vue";
import type { ShellDestination, ShellSection } from "@/components/shell/contracts";
import ResourceState from "@/components/shell/ResourceState.vue";
import AccountActivity from "./AccountActivity.vue";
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
  { id: "home", label: "Inicio", icon: House, tab: "Inicio" },
  { id: "personal", label: "Información personal", icon: UserRound, tab: "Perfil" },
  { id: "security", label: "Acceso y contraseña", icon: ShieldCheck, group: "Seguridad", tab: "Seguridad" },
  { id: "devices", label: "Dispositivos", icon: MonitorSmartphone, group: "Seguridad" },
  { id: "activity", label: "Actividad", icon: History, group: "Seguridad" },
  { id: "apps", label: "Aplicaciones", icon: Blocks, group: "Conexiones", tab: "Apps" },
  { id: "data", label: "Datos y privacidad", icon: Database, group: "Conexiones" },
  { id: "integrations", label: "Mis integraciones", icon: CodeXml, group: "Conexiones" },
];
const destinations: ShellDestination[] = [
  { to: "security/password-title", label: "Cambiar la contraseña", icon: LockKeyhole, place: "Acceso y contraseña", words: "clave" },
  { to: "security/factor-title", label: "Verificación en dos pasos", icon: Smartphone, place: "Acceso y contraseña", words: "2fa codigo respaldo autenticacion" },
  { to: "security/passkeys-title", label: "Llaves de acceso", icon: KeyRound, place: "Acceso y contraseña", words: "passkey huella cara pin" },
  { to: "personal/profile-title", label: "Cambiar la foto, el nombre o el correo", icon: ImageIcon, place: "Información personal", words: "usuario avatar imagen email" },
  { to: "personal/details-title", label: "Teléfono, idioma y dirección", icon: MapPin, place: "Información personal", words: "cumpleaños nacimiento web descripcion" },
  { to: "data/copy-title", label: "Descargar una copia de tus datos", icon: Download, place: "Datos y privacidad", words: "exportar json" },
  { to: "data/copy-title", label: "Eliminar la cuenta", icon: Trash2, place: "Datos y privacidad", words: "borrar baja" },
];
const aliases = { profile: "personal", sessions: "devices" };
const views = { home: AccountOverview, personal: PersonalInfo, security: SecuritySettings, devices: OpenDevices, activity: AccountActivity, apps: ConnectedApps, data: DataPrivacy, integrations: OwnIntegrations };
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
  <AppShell v-model="section" label="Tu cuenta" search-label="Buscar en tu cuenta" :sections="sections" :destinations="destinations" :aliases="aliases" :person="account" :link="account?.role === 'ADMIN' ? { href: '/admin', label: 'Administración' } : undefined">
    <ResourceState :ready="Boolean(account)" :error="error" @retry="load">
      <component :is="view" v-if="account" :key="section" :account="account" @changed="account = $event" />
    </ResourceState>
  </AppShell>
</template>
