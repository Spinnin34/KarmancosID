<script setup lang="ts">
import { ref } from "vue";
import { Check, Copy } from "@lucide/vue";
import Button from "@/components/ui/Button.vue";
import { notify } from "@/lib/feedback";

const props = defineProps<{ value: string; label: string }>();
const copied = ref(false);
async function copy() {
  try { await navigator.clipboard.writeText(props.value); copied.value = true; setTimeout(() => { copied.value = false; }, 2000); }
  catch { notify("El navegador no permitió copiar. Selecciona el texto a mano.", "destructive"); }
}
</script>

<template>
  <div class="secret"><code>{{ value }}</code><Button variant="outline" color="secondary" :prefix-icon="copied ? Check : Copy" :aria-label="`Copiar ${label}`" @click="copy">{{ copied ? "Copiado" : "Copiar" }}</Button></div>
</template>
