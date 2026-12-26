<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref } from "vue";
import { ChevronDown, LogOut, Menu, X } from "@lucide/vue";
import Avatar from "@/components/ui/Avatar.vue";
import DropdownMenu from "@/components/ui/DropdownMenu.vue";
import type { MenuItem, MenuSelection } from "@/components/ui/menu";
import FeedbackHost from "./FeedbackHost.vue";
import QuickSearch from "./QuickSearch.vue";
import type { ShellDestination, ShellSection } from "./contracts";
import { notify } from "@/lib/feedback";
import { errorText } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { useReady } from "@/lib/resource";
import { applyScheme, currentScheme, type Scheme } from "@/lib/scheme";

const props = defineProps<{
  label: string;
  searchLabel: string;
  sections: ShellSection[];
  /** More precise places for the search, besides the sections. */
  destinations?: ShellDestination[];
  /** Addresses used by earlier versions, so saved links keep opening the right place. */
  aliases?: Record<string, string>;
  person?: { displayName: string; picture: string | null } | null;
  link?: { href: string; label: string };
  wide?: boolean;
}>();
const active = defineModel<string>({ required: true });
const scheme = ref<Scheme>("dark");
const ready = useReady();
const main = ref<HTMLElement | null>(null);
const menuOpen = ref(false);

const groups = computed(() => {
  const found = new Map<string, ShellSection[]>();
  for (const section of props.sections) found.set(section.group ?? "", [...found.get(section.group ?? "") ?? [], section]);
  return [...found].map(([name, sections]) => ({ name, sections }));
});
const tabs = computed(() => props.sections.filter((section) => section.tab));
const searchable = computed<ShellDestination[]>(() => [
  ...props.sections.map(({ id, label, icon, group }) => ({ to: id, label, icon, place: group })), ...props.destinations ?? [],
]);
const menu = computed<MenuItem[]>(() => [
  ...(props.link ? [{ id: "link", label: props.link.label }, { id: "line-1", type: "separator" as const }] : []),
  { id: "theme", type: "label", label: "Apariencia" },
  ...([["dark", "Oscuro"], ["light", "Claro"], ["system", "Como el dispositivo"]] as const).map(([value, label]) => ({
    id: `theme-${value}`, type: "radio" as const, group: "theme", value, label, checked: scheme.value === value,
  })),
  { id: "line-2", type: "separator" },
  { id: "sign-out", label: "Cerrar sesión", icon: LogOut },
]);

async function reveal(id: string) {
  // The section loads its data first, so the part that was asked for may take a moment to exist.
  for (let attempt = 0; attempt < 40; attempt++) {
    const target = document.getElementById(id);
    if (target) {
      const sheet = target.closest<HTMLElement>(".sheet") ?? target;
      sheet.scrollIntoView({ block: "center", behavior: "smooth" });
      sheet.classList.add("is-found");
      setTimeout(() => sheet.classList.remove("is-found"), 1800);
      return;
    }
    await new Promise((resolve) => { setTimeout(resolve, 75); });
  }
}

function follow() {
  const [hash = "", part] = decodeURIComponent(location.hash.slice(1)).split("/");
  const id = props.aliases?.[hash] ?? hash;
  const section = props.sections.find((item) => item.id === id) ?? props.sections[0];
  if (!section) return;
  const changed = active.value !== section.id;
  active.value = section.id;
  menuOpen.value = false;
  if (changed) void nextTick(() => { scrollTo({ top: 0 }); main.value?.focus({ preventScroll: true }); });
  if (part) void reveal(part);
}
const closeMenu = (event: KeyboardEvent) => { if (event.key === "Escape") menuOpen.value = false; };
onMounted(() => { scheme.value = currentScheme(); follow(); addEventListener("hashchange", follow); addEventListener("keydown", closeMenu); });
onBeforeUnmount(() => { removeEventListener("hashchange", follow); removeEventListener("keydown", closeMenu); });

function choose(selection: MenuSelection) {
  if (selection.id === "sign-out") void signOut();
  else if (selection.id === "link" && props.link) location.assign(props.link.href);
  else if (selection.value) { scheme.value = selection.value as Scheme; applyScheme(scheme.value); }
}
async function signOut() {
  try { await identityApi("/api/auth/logout", { method: "POST" }); location.assign("/"); }
  catch (cause) { notify(errorText(cause, "No se pudo cerrar la sesión."), "destructive"); }
}
</script>

<template>
  <div class="shell" :class="{ 'shell--wide': wide }">
    <header class="shell-top">
      <a class="brand" href="/cuenta"><img src="/images/karmancos-id-mark.png" alt="" width="28" height="25" />Karmancos <span>ID</span></a>
      <QuickSearch :label="searchLabel" :destinations="searchable" />
      <DropdownMenu v-if="ready" id="account-menu" class="account-trigger" label="Tu cuenta" align="end" :items="menu" @select="choose">
        <template #trigger>
          <Avatar :src="person?.picture ?? undefined" :label="person?.displayName ?? 'Karmancos'" size="sm" /><span class="account-name">{{ person?.displayName }}</span><span class="sr-only">Menú de la cuenta</span><ChevronDown :size="16" aria-hidden="true" />
        </template>
      </DropdownMenu>
    </header>
    <nav id="shell-nav" class="shell-nav" :class="{ 'shell-nav--open': menuOpen }" :aria-label="label">
      <div v-for="group in groups" :key="group.name" class="nav-group">
        <p v-if="group.name">{{ group.name }}</p>
        <ul>
          <li v-for="section in group.sections" :key="section.id">
            <a :href="`#${section.id}`" :aria-current="active === section.id ? 'page' : undefined" @click="menuOpen = false">
              <component :is="section.icon" :size="19" aria-hidden="true" /><span>{{ section.label }}</span><span v-if="section.count" class="tag tag--brand">{{ section.count }}</span>
            </a>
          </li>
        </ul>
      </div>
    </nav>
    <main ref="main" class="shell-main" tabindex="-1"><slot /></main>
    <Transition name="veil"><div v-if="menuOpen" class="shell-veil" @click="menuOpen = false" /></Transition>
    <nav class="shell-tabs" aria-label="Accesos principales">
      <a v-for="section in tabs" :key="section.id" :href="`#${section.id}`" :aria-current="!menuOpen && active === section.id ? 'page' : undefined" @click="menuOpen = false">
        <component :is="section.icon" :size="21" aria-hidden="true" /><span>{{ section.tab }}</span>
      </a>
      <button type="button" :aria-expanded="menuOpen" aria-controls="shell-nav" @click="menuOpen = !menuOpen"><component :is="menuOpen ? X : Menu" :size="21" aria-hidden="true" /><span>Menú</span></button>
    </nav>
    <FeedbackHost />
  </div>
</template>
