<script setup lang="ts">
/** An application's own logo where there is one, and the first letter of its name where there is not. */
defineProps<{ name: string; logo?: string | null }>();
</script>

<template>
  <span class="monogram" :class="{ 'monogram--logo': logo }">
    <img v-if="logo" :src="logo" alt="" width="32" height="32" loading="lazy" decoding="async" />
    <template v-else>{{ name.charAt(0) }}</template>
  </span>
</template>
