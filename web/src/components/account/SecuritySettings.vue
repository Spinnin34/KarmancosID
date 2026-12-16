<script setup lang="ts">
import { nextTick, reactive, ref } from "vue";
import { KeyRound, LockKeyhole, Pencil, Plus, Smartphone, Trash2 } from "@lucide/vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import Modal from "@/components/ui/Modal.vue";
import BackupCodes from "@/components/auth/BackupCodes.vue";
import PasswordField from "@/components/auth/PasswordField.vue";
import TwoFactorSetup from "@/components/auth/TwoFactorSetup.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import type { Account, SecuritySummary } from "./contracts";
import { activityLabel } from "@/lib/activity";
import { askToConfirm, notify, withIdentityCheck } from "@/lib/feedback";
import { formatDate, formatRelative } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { createPasskey, passkeysSupported, wasDismissed, type PasskeySummary } from "@/lib/passkeys";
import { useAction, useResource } from "@/lib/resource";

interface Event { id: string; action: string; device: string; occurredAt: string }

defineProps<{ account: Account }>();
defineEmits<{ changed: [account: Account] }>();
const { busy, run } = useAction();
const supported = passkeysSupported();
const { data, error, reload } = useResource(async () => {
  const [summary, passkeys, activity] = await Promise.all([
    identityApi<SecuritySummary>("/api/account/security"), identityApi<PasskeySummary[]>("/api/account/passkeys"), identityApi<Event[]>("/api/account/activity"),
  ]);
  return { summary, passkeys, activity };
});

const renaming = ref<PasskeySummary | null>(null);
const newName = ref("");
const secondFactor = ref(false);
const codes = ref<string[]>([]);
const changingPassword = ref(false);
const passwords = reactive({ current: "", next: "" });

const addPasskey = () => run("add", async () => {
  try {
    const created = await withIdentityCheck(createPasskey);
    if (!created) return;
    await reload();
    notify("Llave de acceso creada");
    rename(created);
  } catch (cause) { if (!wasDismissed(cause)) throw cause; }
});

function rename(passkey: PasskeySummary) {
  newName.value = passkey.name;
  renaming.value = passkey;
  void nextTick(() => document.getElementById("passkey-name")?.focus());
}
const saveName = () => run("rename", async () => {
  if (!renaming.value) return;
  await identityApi(`/api/account/passkeys/${renaming.value.id}`, { method: "PATCH", body: { name: newName.value } });
  renaming.value = null;
  await reload();
});

async function removePasskey(passkey: PasskeySummary) {
  if (!await askToConfirm({ title: `¿Eliminar «${passkey.name}»?`, description: "Ya no podrás entrar con esta llave. Bórrala también en el gestor de contraseñas de tu dispositivo.", action: "Eliminar llave" })) return;
  await run(passkey.id, async () => {
    const done = await withIdentityCheck(() => identityApi(`/api/account/passkeys/${passkey.id}`, { method: "DELETE" }).then(() => true));
    if (done) { await reload(); notify("Llave eliminada"); }
  });
}

const renewCodes = () => run("codes", async () => {
  const result = await withIdentityCheck(() => identityApi<{ recoveryCodes: string[] }>("/api/auth/mfa/recovery-codes", { method: "POST" }));
  if (result) { codes.value = result.recoveryCodes; await reload(); }
});

async function disableSecondFactor() {
  if (!await askToConfirm({ title: "¿Desactivar la verificación en dos pasos?", description: "Bastará con tu contraseña para entrar en la cuenta.", action: "Desactivar" })) return;
  await run("disable", async () => {
    const done = await withIdentityCheck(() => identityApi("/api/auth/mfa/disable", { method: "POST" }).then(() => true));
    if (done) { await reload(); notify("Verificación en dos pasos desactivada"); }
  });
}

function secondFactorReady(received: string[]) {
  secondFactor.value = false;
  codes.value = received;
  void reload();
}

const changePassword = () => run("password", async () => {
  await identityApi("/api/account/password", { method: "POST", body: { currentPassword: passwords.current, newPassword: passwords.next } });
  location.assign("/login?updated=1");
});
</script>

<template>
  <header class="page-head"><div><h1>Seguridad</h1><p>Elige cómo entras y revisa lo que ha pasado en tu cuenta.</p></div></header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <div v-if="data" class="stack">
      <section class="sheet" aria-labelledby="passkeys-title">
        <div class="sheet-head">
          <div><h2 id="passkeys-title">Llaves de acceso</h2><p>Entra con tu huella, tu cara o el PIN del dispositivo. No se pueden adivinar ni robar con una página falsa.</p></div>
          <Button v-if="supported" :prefix-icon="Plus" :loading="busy === 'add'" @click="addPasskey">Crear llave</Button>
        </div>
        <div v-for="passkey in data.passkeys" :key="passkey.id" class="row">
          <KeyRound class="row-icon" :size="20" aria-hidden="true" />
          <div class="row-main">
            <strong>{{ passkey.name }}</strong>
            <small>{{ passkey.lastUsedAt ? `Usada ${formatRelative(passkey.lastUsedAt)}` : "Sin usar todavía" }}. {{ passkey.synced ? "Se sincroniza entre tus dispositivos" : "Solo en este dispositivo" }}.</small>
          </div>
          <div class="row-actions">
            <button class="icon-button" type="button" :aria-label="`Cambiar el nombre de ${passkey.name}`" @click="rename(passkey)"><Pencil :size="17" aria-hidden="true" /></button>
            <button class="icon-button" type="button" :aria-label="`Eliminar ${passkey.name}`" :disabled="Boolean(busy)" @click="removePasskey(passkey)"><Trash2 :size="17" aria-hidden="true" /></button>
          </div>
        </div>
        <div v-if="!data.passkeys.length" class="empty"><strong>Todavía no tienes llaves</strong><p>{{ supported ? "Se guarda en este dispositivo o en tu gestor de contraseñas." : "Este navegador no admite llaves de acceso. Prueba con una versión reciente." }}</p></div>
      </section>

      <section class="sheet" aria-labelledby="factor-title">
        <div class="sheet-head">
          <div><h2 id="factor-title">Verificación en dos pasos</h2><p>Al entrar con contraseña, pide también un código de tu teléfono.</p></div>
          <Button v-if="!data.summary.mfaEnabled" variant="outline" color="secondary" @click="secondFactor = true">Activar</Button>
        </div>
        <div v-if="data.summary.mfaEnabled" class="row">
          <Smartphone class="row-icon" :size="20" aria-hidden="true" />
          <div class="row-main"><strong>Aplicación de autenticación</strong><small>Quedan {{ data.summary.recoveryCodesLeft }} códigos de respaldo.</small></div>
          <div class="row-actions">
            <Button variant="outline" color="secondary" :loading="busy === 'codes'" @click="renewCodes">Generar códigos nuevos</Button>
            <Button v-if="!data.summary.mfaRequired" variant="outline" color="secondary" :loading="busy === 'disable'" @click="disableSecondFactor">Desactivar</Button>
          </div>
        </div>
      </section>

      <section class="sheet" aria-labelledby="password-title">
        <div class="sheet-head"><div><h2 id="password-title">Contraseña</h2></div></div>
        <div class="row">
          <LockKeyhole class="row-icon" :size="20" aria-hidden="true" />
          <div class="row-main"><strong>Cambiada el {{ formatDate(data.summary.passwordChangedAt) }}</strong><small>Al cambiarla se cierra la sesión en todos tus dispositivos.</small></div>
          <div class="row-actions"><Button variant="outline" color="secondary" @click="changingPassword = true">Cambiar contraseña</Button></div>
        </div>
      </section>

      <section class="sheet" aria-labelledby="activity-title">
        <div class="sheet-head"><div><h2 id="activity-title">Actividad reciente</h2><p>Si no reconoces algo, cambia la contraseña.</p></div></div>
        <div v-for="event in data.activity" :key="event.id" class="row row--slim">
          <div class="row-main"><strong>{{ activityLabel(event.action) }}</strong><small v-if="event.device">{{ event.device }}</small></div>
          <time class="small muted" :datetime="event.occurredAt">{{ formatRelative(event.occurredAt) }}</time>
        </div>
        <div v-if="!data.activity.length" class="empty"><p>Aquí verás los inicios de sesión y los cambios de seguridad.</p></div>
      </section>
    </div>
  </ResourceState>

  <Modal id="passkey-rename" :model-value="Boolean(renaming)" title="Nombre de la llave" description="Para reconocer en qué dispositivo está." size="sm" close-label="Cerrar" @update:model-value="renaming = null">
    <form class="auth-form" @submit.prevent="saveName">
      <Input id="passkey-name" v-model="newName" label="Nombre" maxlength="60" required />
      <Button class="wide" type="submit" :loading="busy === 'rename'">Guardar nombre</Button>
    </form>
  </Modal>
  <Modal id="second-factor" v-model="secondFactor" title="Verificación en dos pasos" size="md" close-label="Cancelar">
    <TwoFactorSetup v-if="secondFactor" @done="secondFactorReady" @cancel="secondFactor = false" />
  </Modal>
  <Modal id="backup-codes" :model-value="codes.length > 0" title="Guarda estos códigos" description="Te dejan entrar si pierdes el teléfono. Cada uno sirve una vez y no volverán a aparecer." size="md" close-label="Cerrar" @update:model-value="codes = []">
    <BackupCodes :codes="codes" />
  </Modal>
  <Modal id="change-password" v-model="changingPassword" title="Cambiar contraseña" size="sm" close-label="Cancelar">
    <form class="auth-form" @submit.prevent="changePassword">
      <PasswordField id="current-password" v-model="passwords.current" label="Contraseña actual" autocomplete="current-password" />
      <PasswordField id="new-password" v-model="passwords.next" label="Contraseña nueva" hint="12 caracteres o más." autocomplete="new-password" :minlength="12" />
      <Button class="wide" type="submit" :loading="busy === 'password'">Cambiar contraseña</Button>
    </form>
  </Modal>
</template>
