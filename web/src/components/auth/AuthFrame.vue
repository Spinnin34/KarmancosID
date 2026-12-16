<script setup lang="ts">
defineProps<{ title: string }>();
</script>

<template>
  <section class="auth-sheet" aria-labelledby="auth-title">
    <header class="auth-intro">
      <slot name="mark">
        <a class="brand" href="/"><img src="/images/karmancos-id-mark.png" alt="" width="28" height="25" />Karmancos <span>ID</span></a>
      </slot>
      <h1 id="auth-title">{{ title }}</h1>
      <p v-if="$slots.lead"><slot name="lead" /></p>
      <div v-if="$slots.aside" class="auth-aside"><slot name="aside" /></div>
    </header>
    <div class="auth-body"><slot /></div>
  </section>
</template>
