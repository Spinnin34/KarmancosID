<script setup lang="ts">
import { scopeInfo } from "@/lib/scopes";

defineProps<{ legend: string }>();
const model = defineModel<string[]>({ required: true });
const scopes = Object.entries(scopeInfo).filter(([scope]) => scope !== "openid");
</script>

<template>
  <fieldset class="scope-options">
    <legend>{{ legend }}</legend>
    <label v-for="[scope, info] in scopes" :key="scope"><input v-model="model" type="checkbox" :value="scope" /><span>{{ info.title }}<small><code>{{ scope }}</code></small></span></label>
  </fieldset>
</template>
