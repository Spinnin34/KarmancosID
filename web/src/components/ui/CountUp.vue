<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";

const props = withDefaults(defineProps<{ value: number; unit?: string; duration?: number }>(), { unit: "", duration: 900 });
const shown = ref(props.value);
let frame = 0;

function play(from: number, to: number) {
  cancelAnimationFrame(frame);
  // A hidden page gets no frames, and the number has to be right when someone looks at it.
  if (from === to || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) { shown.value = to; return; }
  const start = performance.now();
  const step = (now: number) => {
    const progress = Math.min(1, Math.max(0, (now - start) / props.duration));
    shown.value = Math.round(from + (to - from) * (1 - (1 - progress) ** 4));
    if (progress < 1) frame = requestAnimationFrame(step);
  };
  shown.value = from;
  frame = requestAnimationFrame(step);
}
onMounted(() => play(0, props.value));
watch(() => props.value, (value) => play(shown.value, value));
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>

<template>
  <span class="sr-only">{{ value.toLocaleString("es-ES") }}{{ unit }}</span><span aria-hidden="true">{{ shown.toLocaleString("es-ES") }}{{ unit }}</span>
</template>
