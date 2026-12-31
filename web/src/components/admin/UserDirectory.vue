<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import Avatar from "@/components/ui/Avatar.vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import Modal from "@/components/ui/Modal.vue";
import PasswordField from "@/components/auth/PasswordField.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import SecretValue from "@/components/shell/SecretValue.vue";
import type { AdminUser, Overview } from "./contracts";
import { adminChange, askToConfirm, notify } from "@/lib/feedback";
import { formatDate, formatDateTime } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";

const props = defineProps<{ overview: Overview; personId: string }>();
const emit = defineEmits<{ changed: [] }>();
const { busy, run } = useAction();
const query = ref("");
const { data, error, reload } = useResource(() => identityApi<AdminUser[]>(`/api/admin/users?q=${encodeURIComponent(query.value.trim())}`));
let timer: ReturnType<typeof setTimeout> | undefined;
watch(query, () => { clearTimeout(timer); timer = setTimeout(reload, 250); });
onBeforeUnmount(() => clearTimeout(timer));

type Filter = "all" | "admin" | "blocked";
const filter = ref<Filter>("all");
const filters: { id: Filter; label: string }[] = [{ id: "all", label: "Todas" }, { id: "admin", label: "Administran" }, { id: "blocked", label: "Bloqueadas" }];
const visible = computed(() => data.value?.filter((user) => filter.value === "all" || (filter.value === "admin" ? user.role === "ADMIN" : !user.active)) ?? []);

const selected = ref<AdminUser | null>(null);
const recovery = ref<{ recoveryCode: string; expiresAt: string } | null>(null);
const password = ref("");
const draft = reactive({ firstName: "", lastName: "", secondLastName: "", username: "", email: "" });
const self = computed(() => selected.value?.id === props.personId);

function open(user: AdminUser) {
  recovery.value = null;
  password.value = "";
  selected.value = user;
  fill(user);
}
function close() {
  selected.value = null;
  recovery.value = null;
  password.value = "";
}
function fill(user: AdminUser) {
  Object.assign(draft, { firstName: user.firstName, lastName: user.lastName, secondLastName: user.secondLastName, username: user.username, email: user.email });
}

async function replace(user: AdminUser) {
  // The dialog may have been closed, or opened on someone else, while the change was being saved.
  if (selected.value?.id === user.id) selected.value = user;
  if (!user.active) recovery.value = null;
  await reload();
  emit("changed");
}

const save = () => run("save", async () => {
  if (!selected.value) return;
  const user = await adminChange<AdminUser>(`/api/admin/users/${encodeURIComponent(selected.value.id)}/profile`, { method: "PATCH", body: { ...draft } });
  if (selected.value?.id === user.id) fill(user);
  await replace(user);
  notify("Datos guardados. Tendrá que volver a entrar.");
});

async function access(change: { active?: boolean; role?: "USER" | "ADMIN" }) {
  const user = selected.value;
  if (!user) return;
  const texts = change.role === "ADMIN" ? { title: `¿Dar administración a ${user.displayName}?`, description: "Podrá gestionar todas las cuentas y aplicaciones. Tendrá que activar la verificación en dos pasos.", action: "Dar administración" }
    : change.role === "USER" ? { title: `¿Retirar la administración a ${user.displayName}?`, description: "Conserva su cuenta, pero no podrá abrir esta consola.", action: "Retirar" }
    : change.active ? { title: `¿Desbloquear a ${user.displayName}?`, description: "Podrá volver a entrar.", action: "Desbloquear" }
    : { title: `¿Bloquear a ${user.displayName}?`, description: "Se cierran sus sesiones en todas partes y no podrá entrar.", action: "Bloquear" };
  if (!await askToConfirm(texts)) return;
  await run("access", async () => {
    await replace(await adminChange<AdminUser>(`/api/admin/users/${encodeURIComponent(user.id)}/access`, { method: "PATCH", body: change }));
    notify("Acceso actualizado");
  });
}

async function setPassword() {
  const user = selected.value;
  if (!user || busy.value || !password.value.trim()) return;
  if (!await askToConfirm({ title: `¿Cambiar la contraseña de ${user.displayName}?`, description: "La anterior deja de funcionar y se cierran sus sesiones en todas partes.", action: "Cambiar contraseña" })) return;
  await run("password", async () => {
    await adminChange(`/api/admin/users/${encodeURIComponent(user.id)}/password`, { method: "POST", body: { password: password.value } });
    if (selected.value?.id === user.id) { password.value = ""; recovery.value = null; }
    emit("changed");
    notify(`Contraseña de ${user.displayName} cambiada`);
  });
}

async function issueCode() {
  const user = selected.value;
  if (!user || !await askToConfirm({ title: "¿Has comprobado quién lo pide?", description: `Con este código se puede cambiar la contraseña de ${user.email}. Confirma antes su identidad por otro medio.`, action: "Crear código" })) return;
  await run("recovery", async () => {
    const issued = await adminChange<{ recoveryCode: string; expiresAt: string }>(`/api/admin/users/${encodeURIComponent(user.id)}/recovery-code`, { method: "POST" });
    if (selected.value?.id === user.id) recovery.value = issued;
  });
}
</script>

<template>
  <header class="page-head"><div><h1>Cuentas</h1><p>Busca una cuenta para corregir sus datos, cambiar su acceso o ayudar a recuperarla.</p></div></header>
  <section class="sheet" aria-label="Cuentas">
    <div class="toolbar toolbar--top">
      <Input id="user-search" v-model="query" label="Buscar" placeholder="Nombre, usuario o correo" />
      <div class="filter" role="group" aria-label="Filtrar cuentas"><button v-for="item in filters" :key="item.id" type="button" :aria-pressed="filter === item.id" @click="filter = item.id">{{ item.label }}</button></div>
    </div>
    <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
      <TransitionGroup name="row"><div v-for="user in visible" :key="user.id" class="row">
        <Avatar :src="user.picture ?? undefined" :label="user.displayName" />
        <div class="row-main"><strong>{{ user.displayName }}</strong><small>{{ user.email }}, @{{ user.username }}</small></div>
        <span v-if="!user.active" class="tag tag--bad">Bloqueada</span>
        <span v-if="user.role === 'ADMIN'" class="tag tag--brand">Administra</span>
        <Button variant="outline" color="secondary" :aria-label="`Gestionar a ${user.displayName}`" @click="open(user)">Gestionar</Button>
      </div></TransitionGroup>
      <div v-if="!visible.length" class="empty"><p>Ninguna cuenta coincide.</p></div>
    </ResourceState>
  </section>

  <Modal id="user-dialog" :model-value="Boolean(selected)" :title="selected?.displayName ?? ''" :description="selected ? `Cuenta creada el ${formatDate(selected.createdAt)}. ${selected.mfaEnabled ? 'Usa verificación en dos pasos.' : 'Sin verificación en dos pasos.'}` : ''" size="lg" close-label="Cerrar" @update:model-value="close">
    <div v-if="selected" class="stack">
      <p v-if="self" class="notice">Esta es tu cuenta. Cambia tus datos en <a href="/cuenta#personal">Información personal</a>.</p>
      <template v-else>
        <form class="form-grid" @submit.prevent="save">
          <Input id="user-first-name" v-model="draft.firstName" label="Nombre" maxlength="80" autocomplete="off" required />
          <Input id="user-last-name" v-model="draft.lastName" label="Primer apellido" maxlength="80" autocomplete="off" required />
          <Input id="user-second-last-name" v-model="draft.secondLastName" label="Segundo apellido (opcional)" maxlength="80" autocomplete="off" />
          <Input id="user-username" v-model="draft.username" label="Usuario" maxlength="32" autocomplete="off" autocapitalize="none" required />
          <Input id="user-email" v-model="draft.email" class="span" label="Correo electrónico" type="email" maxlength="320" autocomplete="off" hint="Al guardar se cierran sus sesiones." required />
          <div class="form-actions"><Button type="submit" :loading="busy === 'save'" :disabled="Boolean(busy)">Guardar cambios</Button></div>
        </form>
        <form class="form-section dialog-section" @submit.prevent="setPassword">
          <div><h3>Contraseña</h3><p>Pon la que quieras y dásela a su titular. No puedes ver la actual.</p></div>
          <PasswordField id="user-password" v-model="password" label="Contraseña nueva" autocomplete="new-password" any-password hint="Sin requisitos: vale cualquiera de hasta 128 caracteres." />
          <div class="form-actions"><Button type="submit" :loading="busy === 'password'" :disabled="Boolean(busy) || !password.trim()">Cambiar contraseña</Button></div>
        </form>
        <section class="form-section dialog-section" aria-labelledby="user-recovery-title">
          <div><h3 id="user-recovery-title">Código de recuperación</h3><p>Para que elija la contraseña por su cuenta. {{ selected.role === "ADMIN" ? "Quita sus llaves de acceso y conserva los dos pasos." : "Al usarlo se quitan sus llaves de acceso y los dos pasos." }}</p></div>
          <div v-if="recovery" class="dialog-section reveal">
            <SecretValue :value="recovery.recoveryCode" label="código de recuperación" />
            <p class="small muted">Válido hasta el {{ formatDateTime(recovery.expiresAt) }}. Entrégalo en persona o por un canal seguro: no volverá a mostrarse.</p>
          </div>
          <Button variant="outline" color="secondary" :loading="busy === 'recovery'" :disabled="Boolean(busy) || !selected.active" @click="issueCode">{{ recovery ? "Crear otro código" : "Crear código de recuperación" }}</Button>
        </section>
        <section class="form-section dialog-section" aria-labelledby="user-access-title">
          <div><h3 id="user-access-title">Acceso</h3></div>
          <div class="photo-actions">
            <Button variant="outline" color="secondary" :disabled="Boolean(busy)" @click="access({ role: selected.role === 'ADMIN' ? 'USER' : 'ADMIN' })">{{ selected.role === "ADMIN" ? "Retirar administración" : "Dar administración" }}</Button>
            <Button variant="outline" color="secondary" :class="{ danger: selected.active }" :disabled="Boolean(busy)" @click="access({ active: !selected.active })">{{ selected.active ? "Bloquear cuenta" : "Desbloquear cuenta" }}</Button>
          </div>
        </section>
      </template>
    </div>
  </Modal>
</template>
