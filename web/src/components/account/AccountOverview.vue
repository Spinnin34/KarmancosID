<script setup lang="ts">
import { computed } from "vue";
import { Check, ChevronRight, CircleAlert } from "@lucide/vue";
import Avatar from "@/components/ui/Avatar.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { Account, SecuritySummary } from "./contracts";
import { formatDate, formatRelative } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useResource } from "@/lib/resource";

defineProps<{ account: Account }>();
defineEmits<{ changed: [account: Account] }>();
const { data, error, reload } = useResource(() => identityApi<SecuritySummary>("/api/account/security"));

const checks = computed(() => {
  const value = data.value;
  if (!value) return [];
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return [
    value.passkeys
      ? { done: true, title: "Entras con llave de acceso", detail: plural(value.passkeys, "llave guardada", "llaves guardadas"), href: "#security" }
      : { done: false, title: "Crea una llave de acceso", detail: "Entra con tu huella, tu cara o el PIN del dispositivo, sin escribir la contraseña.", href: "#security" },
    value.mfaEnabled
      ? { done: value.recoveryCodesLeft > 2, title: "Verificación en dos pasos activada", detail: value.recoveryCodesLeft > 2 ? plural(value.recoveryCodesLeft, "código de respaldo", "códigos de respaldo") : `Te quedan ${plural(value.recoveryCodesLeft, "código de respaldo", "códigos de respaldo")}. Genera otros.`, href: "#security" }
      : { done: value.passkeys > 0, title: "Verificación en dos pasos desactivada", detail: "Pide también un código de tu teléfono cuando entras con contraseña.", href: "#security" },
    { done: true, title: "Contraseña", detail: `Última vez que la cambiaste: ${formatRelative(value.passwordChangedAt)}`, href: "#security" },
    { done: true, title: plural(value.sessions, "dispositivo conectado", "dispositivos conectados"), detail: "Comprueba que los reconoces todos.", href: "#devices" },
  ];
});
</script>

<template>
  <header class="identity">
    <Avatar :src="account.picture ?? undefined" :label="account.displayName" size="xl" />
    <div><h1>{{ account.displayName }}</h1><p>{{ account.email }}</p></div>
  </header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <section class="sheet" aria-labelledby="protection-title">
      <div class="sheet-head"><div><h2 id="protection-title">Protección de tu cuenta</h2></div></div>
      <a v-for="check in checks" :key="check.title" class="row row-link" :href="check.href">
        <span class="status-dot" :class="{ 'status-dot--todo': !check.done }"><Check v-if="check.done" :size="18" aria-label="Correcto" /><CircleAlert v-else :size="18" aria-label="Recomendado" /></span>
        <div class="row-main"><strong>{{ check.title }}</strong><small>{{ check.detail }}</small></div>
        <ChevronRight class="row-icon" :size="18" aria-hidden="true" />
      </a>
    </section>
    <p class="page-note">Cuenta creada el {{ formatDate(account.createdAt) }}</p>
  </ResourceState>
</template>
