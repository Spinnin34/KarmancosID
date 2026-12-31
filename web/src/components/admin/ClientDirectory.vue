<script setup lang="ts">
import { computed, ref } from "vue";
import { ChevronRight, Plus } from "@lucide/vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import Modal from "@/components/ui/Modal.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import AppMark from "@/components/ui/AppMark.vue";
import SecretValue from "@/components/shell/SecretValue.vue";
import ClientForm from "./ClientForm.vue";
import type { AdminClient, Overview } from "./contracts";
import { adminChange, askToConfirm, notify } from "@/lib/feedback";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";

defineProps<{ overview: Overview; personId: string }>();
const emit = defineEmits<{ changed: [] }>();
const { busy, run } = useAction();
const { data, error, reload } = useResource(() => identityApi<AdminClient[]>("/api/admin/clients"));
const query = ref("");
const visible = computed(() => data.value?.filter((client) => [client.name, client.clientId, ...client.redirectUris].join(" ").toLowerCase().includes(query.value.trim().toLowerCase())) ?? []);
const selectedId = ref("");
const selected = computed(() => data.value?.find((client) => client.id === selectedId.value) ?? null);
const creating = ref(false);
const secret = ref("");
const host = (client: AdminClient) => { try { return new URL(client.redirectUris[0] ?? "").host; } catch { return client.clientId; } };

function open(id: string) { secret.value = ""; selectedId.value = id; }
async function saved(created: { id: string; clientSecret: string | null } | null) {
  creating.value = false;
  // Changing the type replaces the credentials, so a secret still on screen may no longer work.
  secret.value = "";
  await reload();
  emit("changed");
  if (created) { open(created.id); secret.value = created.clientSecret ?? ""; }
}

async function showSecret(client: AdminClient, rotate = false) {
  if (rotate && !await askToConfirm({ title: "¿Crear un secreto nuevo?", description: `${client.name} dejará de poder conectarse hasta que pongas el secreto nuevo en su servidor.`, action: "Crear secreto" })) return;
  await run("secret", async () => {
    secret.value = (await adminChange<{ secret: string }>(`/api/admin/clients/${encodeURIComponent(client.id)}/secret`, { method: "POST", body: { rotate } })).secret;
    if (rotate) await reload();
  });
}

async function toggle(client: AdminClient) {
  if (!client.disabled && !await askToConfirm({ title: `¿Poner ${client.name} en pausa?`, description: "Nadie podrá entrar con su cuenta Karmancos hasta que la reactives.", action: "Poner en pausa" })) return;
  await run("status", async () => {
    await adminChange(`/api/admin/clients/${encodeURIComponent(client.id)}/status`, { method: "PATCH", body: { disabled: !client.disabled } });
    await reload();
    notify(client.disabled ? "Aplicación reactivada" : "Aplicación en pausa");
  });
}

async function remove(client: AdminClient) {
  if (!await askToConfirm({ title: `¿Eliminar ${client.name}?`, description: "Dejará de funcionar el acceso con Karmancos y no se puede deshacer. Si dudas, ponla en pausa.", action: "Eliminar aplicación" })) return;
  await run("delete", async () => {
    await adminChange(`/api/admin/clients/${encodeURIComponent(client.id)}`, { method: "DELETE" });
    selectedId.value = "";
    await reload();
    emit("changed");
    notify("Aplicación eliminada");
  });
}
</script>

<template>
  <header class="page-head"><div><h1>Aplicaciones</h1><p>Los servicios que pueden iniciar sesión con Karmancos.</p></div><Button :prefix-icon="Plus" @click="creating = true">Añadir aplicación</Button></header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <section class="sheet" aria-label="Aplicaciones registradas">
      <div v-if="data?.length" class="toolbar toolbar--top"><Input id="client-search" v-model="query" label="Buscar" placeholder="Nombre, identificador o dominio" /></div>
      <TransitionGroup name="row"><button v-for="client in visible" :key="client.id" type="button" class="row row-link" @click="open(client.id)">
        <AppMark :name="client.name" :logo="client.logo" aria-hidden="true" />
        <span class="row-main"><strong>{{ client.name }}</strong><small>{{ host(client) }}</small></span>
        <span v-if="client.disabled" class="tag tag--warn">En pausa</span>
        <span v-if="client.clientType === 'confidential' && !client.secretAvailable" class="tag tag--warn">Sin secreto guardado</span>
        <ChevronRight class="row-icon" :size="18" aria-hidden="true" />
      </button></TransitionGroup>
      <div v-if="!visible.length" class="empty"><strong>{{ query ? "Ninguna aplicación coincide" : "Todavía no hay aplicaciones" }}</strong><p v-if="!query">Añade la primera o aprueba una solicitud.</p></div>
    </section>
  </ResourceState>

  <Modal id="client-create" v-model="creating" title="Añadir aplicación" size="lg" close-label="Cancelar"><ClientForm v-if="creating" @saved="saved" /></Modal>

  <Modal id="client-dialog" :model-value="Boolean(selected)" :title="selected?.name ?? ''" size="lg" close-label="Cerrar" @update:model-value="selectedId = ''">
    <div v-if="selected" class="stack">
      <dl class="facts">
        <div class="span"><dt>Identificador (client_id)</dt><dd><SecretValue :value="selected.clientId" label="identificador" /></dd></div>
        <div v-if="selected.clientType === 'confidential'" class="span">
          <dt>Secreto, solo para el servidor de la aplicación</dt>
          <dd v-if="secret"><SecretValue :value="secret" label="secreto" /></dd>
          <dd class="photo-actions">
            <Button v-if="selected.secretAvailable && !secret" variant="outline" color="secondary" :loading="busy === 'secret'" @click="showSecret(selected)">Ver secreto</Button>
            <Button variant="outline" color="secondary" :disabled="Boolean(busy)" @click="showSecret(selected, true)">Crear uno nuevo</Button>
          </dd>
        </div>
      </dl>
      <ClientForm :key="selected.id" :client="selected" @saved="saved" @logo="reload" />
      <div class="form-section photo-actions">
        <Button variant="outline" color="secondary" :loading="busy === 'status'" @click="toggle(selected)">{{ selected.disabled ? "Reactivar" : "Poner en pausa" }}</Button>
        <Button variant="outline" color="secondary" class="danger" :loading="busy === 'delete'" @click="remove(selected)">Eliminar aplicación</Button>
      </div>
    </div>
  </Modal>
</template>
