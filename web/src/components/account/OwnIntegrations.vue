<script setup lang="ts">
import { reactive } from "vue";
import Button from "@/components/ui/Button.vue";
import ResourceState from "@/components/shell/ResourceState.vue";
import SecretValue from "@/components/shell/SecretValue.vue";
import type { Account } from "./contracts";
import { askToConfirm, withIdentityCheck } from "@/lib/feedback";
import { identityApi } from "@/lib/identity-api";
import { useAction, useResource } from "@/lib/resource";

interface Integration { id: string; name: string; status: "PENDING" | "REJECTED" | "ACTIVE" | "PAUSED"; clientId?: string; clientType?: "public" | "confidential"; redirectUris: string[]; scopes: string[] }
defineProps<{ account: Account }>();
defineEmits<{ changed: [account: Account] }>();
const { busy, run } = useAction();
const { data, error, reload } = useResource(() => identityApi<Integration[]>("/api/account/integrations"));
const secrets = reactive<Record<string, string>>({});
const statuses = {
  PENDING: { label: "En revisión", tone: "tag--warn" }, REJECTED: { label: "Rechazada", tone: "tag--bad" },
  ACTIVE: { label: "Activa", tone: "tag--good" }, PAUSED: { label: "En pausa", tone: "tag--warn" },
};

async function showSecret(item: Integration, rotate = false) {
  if (rotate && !await askToConfirm({ title: "¿Renovar el secreto?", description: `${item.name} dejará de poder conectarse hasta que pongas el secreto nuevo en su servidor.`, action: "Renovar secreto" })) return;
  await run(item.id, async () => {
    const result = await withIdentityCheck(() => identityApi<{ secret: string }>(`/api/account/integrations/${encodeURIComponent(item.id)}/secret`, { method: "POST", body: { rotate } }));
    if (result) secrets[item.id] = result.secret;
  });
}
const request = () => location.assign("/desarrolladores#solicitar");
</script>

<template>
  <header class="page-head"><div><h1>Mis integraciones</h1><p>Las aplicaciones que has conectado tú como desarrollador.</p></div><Button @click="request">Conectar una aplicación</Button></header>
  <ResourceState :ready="Boolean(data)" :error="error" @retry="reload">
    <section class="sheet" aria-label="Integraciones">
      <div v-for="item in data" :key="item.id" class="row row--stack">
        <span class="monogram" aria-hidden="true">{{ item.name.charAt(0) }}</span>
        <div class="row-main"><strong>{{ item.name }}</strong><small>{{ item.redirectUris[0] }}</small></div>
        <span class="tag" :class="statuses[item.status].tone">{{ statuses[item.status].label }}</span>
        <dl v-if="item.clientId" class="row-detail facts">
          <div class="span"><dt>Identificador (client_id)</dt><dd><SecretValue :value="item.clientId" label="identificador" /></dd></div>
          <div v-if="item.clientType === 'confidential'" class="span">
            <dt>Secreto</dt>
            <dd v-if="secrets[item.id]"><SecretValue :value="secrets[item.id] ?? ''" label="secreto" /></dd>
            <dd class="photo-actions">
              <Button v-if="!secrets[item.id]" variant="outline" color="secondary" :loading="busy === item.id" @click="showSecret(item)">Ver secreto</Button>
              <Button variant="outline" color="secondary" :disabled="Boolean(busy)" @click="showSecret(item, true)">Renovar</Button>
            </dd>
          </div>
        </dl>
      </div>
      <div v-if="data && !data.length" class="empty"><strong>Aún no has conectado ninguna</strong><p>Añade «Continuar con Karmancos» a tu web o tu aplicación. Revisamos cada solicitud antes de activarla.</p></div>
    </section>
  </ResourceState>
</template>
