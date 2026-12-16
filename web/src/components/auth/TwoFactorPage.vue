<script setup lang="ts">
import { ref } from "vue";
import Button from "@/components/ui/Button.vue";
import FeedbackHost from "@/components/shell/FeedbackHost.vue";
import AuthFrame from "./AuthFrame.vue";
import BackupCodes from "./BackupCodes.vue";
import TwoFactorSetup from "./TwoFactorSetup.vue";
import { safePath } from "@/lib/format";

const codes = ref<string[]>([]);
const next = ref("/admin");
function done(received: string[], destination: string | undefined) {
  codes.value = received;
  next.value = safePath(destination, "/admin");
}
const leave = (path: string) => location.assign(path);
</script>

<template>
  <AuthFrame :title="codes.length ? 'Guarda estos códigos' : 'Protege tu acceso'">
    <template #lead>
      <template v-if="codes.length">Te dejan entrar si pierdes el teléfono. Cada uno sirve una vez y no volverán a aparecer.</template>
      <template v-else>Las cuentas administradoras necesitan un segundo paso además de la contraseña.</template>
    </template>
    <TwoFactorSetup v-if="!codes.length" @done="done" @cancel="leave('/login')" />
    <div v-else class="auth-form">
      <BackupCodes :codes="codes" />
      <Button class="wide" @click="leave(next)">Ya los he guardado</Button>
    </div>
    <FeedbackHost />
  </AuthFrame>
</template>
