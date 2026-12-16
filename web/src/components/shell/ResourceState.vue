<script setup lang="ts">
import Button from "@/components/ui/Button.vue";
import Spinner from "@/components/ui/Spinner.vue";

defineProps<{ ready: boolean; error: string }>();
defineEmits<{ retry: [] }>();
</script>

<template>
  <slot v-if="ready" />
  <div v-else-if="error" class="sheet"><div class="empty" role="alert"><strong>{{ error }}</strong><p><Button variant="outline" color="secondary" @click="$emit('retry')">Volver a intentar</Button></p></div></div>
  <div v-else class="waiting"><Spinner label="Cargando" color="primary" /></div>
</template>
