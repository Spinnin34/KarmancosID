<script setup lang="ts">
import { ref } from "vue";
import Input from "@/components/ui/Input.vue";

defineProps<{
  id: string; label: string; autocomplete: "current-password" | "new-password";
  /** For passwords an administrator sets, which skip the sign-up rules. */
  anyPassword?: boolean; hint?: string;
}>();
const model = defineModel<string>({ default: "" });
const visible = ref(false);
</script>

<template>
  <div class="password-field">
    <Input :id="id" v-model="model" :label="label" :hint="hint ?? (autocomplete === 'new-password' && !anyPassword ? 'Mínimo 8 caracteres, con una mayúscula, una minúscula y un número.' : undefined)" :type="visible ? 'text' : 'password'" :autocomplete="autocomplete" :minlength="autocomplete === 'new-password' && !anyPassword ? 8 : undefined" maxlength="128" spellcheck="false" autocapitalize="none" required />
    <label class="check-line"><input v-model="visible" type="checkbox" />Mostrar contraseña</label>
  </div>
</template>
