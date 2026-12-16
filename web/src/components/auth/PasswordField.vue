<script setup lang="ts">
import { ref } from "vue";
import Input from "@/components/ui/Input.vue";

defineProps<{ id: string; label: string; autocomplete: "current-password" | "new-password"; hint?: string; minlength?: number }>();
const model = defineModel<string>({ default: "" });
const visible = ref(false);
</script>

<template>
  <div class="password-field">
    <Input :id="id" v-model="model" :label="label" :hint="hint" :type="visible ? 'text' : 'password'" :autocomplete="autocomplete" :minlength="minlength" maxlength="128" spellcheck="false" autocapitalize="none" required />
    <label class="check-line"><input v-model="visible" type="checkbox" />Mostrar contraseña</label>
  </div>
</template>
