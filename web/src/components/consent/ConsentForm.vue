<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { ArrowRightLeft } from "@lucide/vue";
import AppMark from "@/components/ui/AppMark.vue";
import Avatar from "@/components/ui/Avatar.vue";
import Button from "@/components/ui/Button.vue";
import Spinner from "@/components/ui/Spinner.vue";
import AuthFrame from "@/components/auth/AuthFrame.vue";
import { errorText } from "@/lib/format";
import { getIdentityCsrfToken, identityApi } from "@/lib/identity-api";
import { isPreviewMode } from "@/lib/preview-mode";
import { scopeInfo } from "@/lib/scopes";

interface Client { name: string; domain: string; logo: string | null; description?: string; privacyPolicyUrl?: string; termsUrl?: string }
interface Person { displayName: string; email: string; picture: string | null }

const clientId = ref("");
const state = ref("");
const requested = ref<string[]>([]);
const selected = ref<string[]>([]);
const client = ref<Client | null>(null);
const person = ref<Person | null>(null);
const csrf = ref("");
const loading = ref(true);
const submitting = ref<"" | "allow" | "deny">("");
const error = ref("");
const previewResult = ref("");

const optional = computed(() => requested.value.filter((scope) => scope !== "openid"));
const title = computed(() => client.value ? `${client.value.name} quiere acceder a tu cuenta` : loading.value ? "Comprobando la solicitud" : "No se pudo abrir la solicitud");

async function load() {
  loading.value = true;
  error.value = "";
  try {
    if (!clientId.value || !state.value) throw new Error("La solicitud está incompleta. Vuelve a la aplicación e inténtalo otra vez.");
    const [info, me, token] = await Promise.all([
      identityApi<Client>(`/api/public/clients/${encodeURIComponent(clientId.value)}`), identityApi<Person>("/api/auth/me"), getIdentityCsrfToken(),
    ]);
    client.value = info; person.value = me; csrf.value = token;
  } catch (cause) { error.value = errorText(cause, "No se pudo comprobar la aplicación."); }
  finally { loading.value = false; }
}

const release = () => { submitting.value = ""; };
onMounted(() => {
  const query = new URLSearchParams(location.search);
  clientId.value = query.get("client_id") ?? "";
  state.value = query.get("state") ?? "";
  requested.value = [...new Set(["openid", ...query.getAll("scope").flatMap((scope) => scope.split(/\s+/))])].filter((scope) => scope in scopeInfo);
  selected.value = [...optional.value];
  // Coming back with the browser's back button restores the page with its button still spinning.
  addEventListener("pageshow", release);
  void load();
});
onBeforeUnmount(() => removeEventListener("pageshow", release));

// Native posts, so the browser itself follows the redirect back to the app.
function submit(event: Event, decision: "allow" | "deny") {
  if (submitting.value) { event.preventDefault(); return; }
  submitting.value = decision;
  if (!isPreviewMode()) return;
  event.preventDefault();
  submitting.value = "";
  previewResult.value = decision === "allow" ? "Acceso permitido. La aplicación recibiría ahora la respuesta." : "Acceso cancelado. La aplicación recibiría un rechazo.";
}
</script>

<template>
  <AuthFrame :title="title">
    <template v-if="client" #mark>
      <div class="link-pair" aria-hidden="true">
        <span class="brand-tile"><img src="/images/karmancos-id-mark.png" alt="" /></span><ArrowRightLeft :size="18" /><AppMark :name="client.name" :logo="client.logo" />
      </div>
    </template>
    <template v-if="client" #lead>{{ client.domain }}<template v-if="client.description"><br />{{ client.description }}</template></template>
    <template v-if="person && client" #aside>
      <div class="signed-as">
        <Avatar :src="person.picture ?? undefined" :label="person.displayName" size="sm" />
        <div class="row-main small"><strong>{{ person.displayName }}</strong><small>{{ person.email }}</small></div>
      </div>
    </template>

    <div v-if="loading" class="auth-wait"><Spinner label="Comprobando la aplicación" color="primary" /></div>
    <div v-else-if="!client" class="auth-form">
      <p class="notice notice--bad" role="alert">{{ error }}</p>
      <div class="auth-row"><button class="text-button" type="button" @click="load">Volver a intentar</button><a href="/cuenta">Ir a mi cuenta</a></div>
    </div>

    <div v-else class="auth-form">
      <p v-if="previewResult" class="notice notice--good" role="status">{{ previewResult }}</p>
      <form id="consent-allow" method="post" action="/oauth2/authorize" @submit="submit($event, 'allow')">
        <input type="hidden" name="_csrf" :value="csrf" />
        <input type="hidden" name="client_id" :value="clientId" />
        <input type="hidden" name="state" :value="state" />
        <input type="hidden" name="scope" value="openid" />
        <div class="scope-list" role="group" aria-label="Permisos que pide la aplicación">
          <div class="scope">
            <component :is="scopeInfo.openid?.icon" :size="20" aria-hidden="true" />
            <div><strong>{{ scopeInfo.openid?.title }}</strong><small>{{ scopeInfo.openid?.description }}</small></div>
          </div>
          <label v-for="scope in optional" :key="scope" class="scope">
            <component :is="scopeInfo[scope]?.icon" :size="20" aria-hidden="true" />
            <div><strong>{{ scopeInfo[scope]?.title }}</strong><small>{{ scopeInfo[scope]?.description }}</small></div>
            <input v-model="selected" type="checkbox" name="scope" :value="scope" />
          </label>
        </div>
      </form>
      <p class="small muted">
        Puedes retirar el permiso cuando quieras desde tu cuenta.
        <template v-if="client.privacyPolicyUrl"><a :href="client.privacyPolicyUrl" target="_blank" rel="noopener noreferrer">Privacidad de {{ client.name }}</a>. </template>
        <template v-if="client.termsUrl"><a :href="client.termsUrl" target="_blank" rel="noopener noreferrer">Condiciones</a>.</template>
      </p>
      <div class="button-pair">
        <form method="post" action="/oauth2/authorize" @submit="submit($event, 'deny')">
          <input type="hidden" name="_csrf" :value="csrf" />
          <input type="hidden" name="client_id" :value="clientId" />
          <input type="hidden" name="state" :value="state" />
          <input type="hidden" name="decision" value="deny" />
          <Button type="submit" variant="outline" color="secondary" :loading="submitting === 'deny'">Cancelar</Button>
        </form>
        <Button type="submit" form="consent-allow" :loading="submitting === 'allow'">Permitir</Button>
      </div>
    </div>
  </AuthFrame>
</template>
