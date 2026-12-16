<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, ref, type Component } from "vue";
import { LogOut, Monitor, Moon, Sun } from "@lucide/vue";
import Avatar from "@/components/ui/Avatar.vue";
import FeedbackHost from "./FeedbackHost.vue";
import { notify } from "@/lib/feedback";
import { errorText } from "@/lib/format";
import { identityApi } from "@/lib/identity-api";
import { applyScheme, currentScheme, type Scheme } from "@/lib/scheme";

export interface ShellSection { id: string; label: string; icon: Component; count?: number }

const props = defineProps<{
  label: string;
  sections: ShellSection[];
  /** Addresses used by earlier versions, so saved links keep opening the right place. */
  aliases?: Record<string, string>;
  person?: { displayName: string; picture: string | null } | null;
  link?: { href: string; label: string };
  wide?: boolean;
}>();
const active = defineModel<string>({ required: true });
const scheme = ref<Scheme>("system");
const main = ref<HTMLElement | null>(null);
const schemes = { system: { icon: Monitor, label: "Tema del sistema", next: "light" }, light: { icon: Sun, label: "Tema claro", next: "dark" }, dark: { icon: Moon, label: "Tema oscuro", next: "system" } } as const;

function follow() {
  const hash = decodeURIComponent(location.hash.slice(1));
  const id = props.aliases?.[hash] ?? hash;
  const section = props.sections.find((item) => item.id === id) ?? props.sections[0];
  if (!section) return;
  const changed = active.value !== section.id;
  active.value = section.id;
  if (changed) void nextTick(() => { scrollTo({ top: 0 }); main.value?.focus({ preventScroll: true }); document.querySelector('.shell-nav [aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" }); });
}
onMounted(() => { scheme.value = currentScheme(); follow(); addEventListener("hashchange", follow); });
onBeforeUnmount(() => removeEventListener("hashchange", follow));

function nextScheme() {
  scheme.value = schemes[scheme.value].next;
  applyScheme(scheme.value);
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
      <div class="shell-tools">
        <a v-if="link" :href="link.href">{{ link.label }}</a>
        <button class="icon-button" type="button" :aria-label="`${schemes[scheme].label}. Cambiar`" :title="schemes[scheme].label" @click="nextScheme"><component :is="schemes[scheme].icon" :size="19" aria-hidden="true" /></button>
        <button class="icon-button" type="button" aria-label="Cerrar sesión" title="Cerrar sesión" @click="signOut"><LogOut :size="19" aria-hidden="true" /></button>
        <Avatar v-if="person" :src="person.picture ?? undefined" :label="person.displayName" size="sm" />
      </div>
    </header>
    <nav class="shell-nav" :aria-label="label">
      <ul>
        <li v-for="section in sections" :key="section.id">
          <a :href="`#${section.id}`" :aria-current="active === section.id ? 'page' : undefined">
            <component :is="section.icon" :size="19" aria-hidden="true" /><span>{{ section.label }}</span><span v-if="section.count" class="tag tag--brand">{{ section.count }}</span>
          </a>
        </li>
      </ul>
    </nav>
    <main ref="main" class="shell-main" tabindex="-1"><slot /></main>
    <FeedbackHost />
  </div>
</template>
