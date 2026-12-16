<script setup lang="ts">
import { ref } from "vue";
import { Copy, Download } from "@lucide/vue";
import Button from "@/components/ui/Button.vue";
import { downloadFile } from "@/lib/format";

const props = defineProps<{ codes: string[] }>();
const copied = ref(false);
const failed = ref(false);

async function copy() {
  try { await navigator.clipboard.writeText(props.codes.join("\n")); copied.value = true; }
  catch { failed.value = true; }
}
const download = () => downloadFile("karmancos-id-codigos.txt", `Códigos de respaldo de Karmancos ID\n\n${props.codes.join("\n")}\n`, "text/plain");
</script>

<template>
  <div class="auth-form">
    <ul class="code-grid" aria-label="Códigos de respaldo"><li v-for="code in codes" :key="code"><code>{{ code }}</code></li></ul>
    <div class="photo-actions">
      <Button variant="outline" color="secondary" :prefix-icon="Copy" @click="copy">{{ copied ? "Copiados" : "Copiar" }}</Button>
      <Button variant="outline" color="secondary" :prefix-icon="Download" @click="download">Descargar</Button>
    </div>
    <p v-if="failed" class="notice notice--bad" role="alert">El navegador no permitió copiar. Descárgalos o selecciónalos a mano.</p>
  </div>
</template>
