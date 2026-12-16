<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { CornerDownLeft, Search } from "@lucide/vue";
import Input from "@/components/ui/Input.vue";
import Modal from "@/components/ui/Modal.vue";
import type { ShellDestination } from "./contracts";
import { useReady } from "@/lib/resource";

const props = defineProps<{ label: string; destinations: ShellDestination[] }>();
const ready = useReady();
const open = ref(false);
const query = ref("");
const selected = ref(0);

const plain = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const results = computed(() => {
  const words = plain(query.value).split(/\s+/).filter(Boolean);
  return props.destinations.filter((item) => {
    const text = plain(`${item.label} ${item.place ?? ""} ${item.words ?? ""}`);
    return words.every((word) => text.includes(word));
  });
});
watch(query, () => { selected.value = 0; });
watch(open, (value) => {
  if (!value) return;
  query.value = "";
  selected.value = 0;
  // The dialog focuses itself on the next tick; the field takes over right after.
  void nextTick(() => nextTick(() => document.getElementById("quick-search")?.focus()));
});

function move(step: number) {
  if (!results.value.length) return;
  selected.value = (selected.value + step + results.value.length) % results.value.length;
  void nextTick(() => document.getElementById(`quick-${selected.value}`)?.scrollIntoView({ block: "nearest" }));
}
function go(item = results.value[selected.value]) {
  if (!item) return;
  open.value = false;
  location.hash = item.to;
}
function shortcut(event: KeyboardEvent) {
  if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
  event.preventDefault();
  open.value = !open.value;
}
onMounted(() => addEventListener("keydown", shortcut));
onBeforeUnmount(() => removeEventListener("keydown", shortcut));
</script>

<template>
  <button class="search-trigger" type="button" :aria-label="label" aria-keyshortcuts="Control+K" @click="open = true">
    <Search :size="17" aria-hidden="true" /><span>{{ label }}</span><kbd>Ctrl K</kbd>
  </button>
  <Modal v-if="ready" id="quick-search-panel" v-model="open" :title="label" size="md" close-label="Cerrar">
    <div class="search" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="go()">
      <Input
        id="quick-search" v-model="query" label="Qué quieres hacer" placeholder="Contraseña, foto, dispositivos…" role="combobox" autocomplete="off" spellcheck="false"
        aria-expanded="true" aria-controls="quick-results" aria-autocomplete="list" :aria-activedescendant="results.length ? `quick-${selected}` : undefined"
      />
      <ul id="quick-results" class="search-results" role="listbox" aria-label="Resultados">
        <li v-for="(item, index) in results" :id="`quick-${index}`" :key="item.label" role="option" :aria-selected="index === selected" @mousemove="selected = index" @click="go(item)">
          <component :is="item.icon" :size="18" aria-hidden="true" />
          <span>{{ item.label }}<small v-if="item.place">{{ item.place }}</small></span>
          <CornerDownLeft v-if="index === selected" :size="16" aria-hidden="true" />
        </li>
      </ul>
      <p v-if="!results.length" class="muted small" role="status">No hay nada con «{{ query }}».</p>
    </div>
  </Modal>
</template>
