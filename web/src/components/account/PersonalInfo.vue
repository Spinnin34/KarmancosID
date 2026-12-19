<script setup lang="ts">
import { reactive, ref } from "vue";
import { Trash2, Upload } from "@lucide/vue";
import Avatar from "@/components/ui/Avatar.vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import Select from "@/components/ui/Select.vue";
import Textarea from "@/components/ui/Textarea.vue";
import type { Account, AccountDetails } from "./contracts";
import { notify, withIdentityCheck } from "@/lib/feedback";
import { identityApi } from "@/lib/identity-api";
import { prepareProfilePicture } from "@/lib/profile-picture";
import { useAction } from "@/lib/resource";

const props = defineProps<{ account: Account }>();
const emit = defineEmits<{ changed: [account: Account] }>();
const { busy, run } = useAction();
const picker = ref<HTMLInputElement | null>(null);

const profile = reactive({
  firstName: props.account.firstName, lastName: props.account.lastName, secondLastName: props.account.secondLastName,
  username: props.account.username, email: props.account.email,
});
const { address, ...rest } = props.account.details;
const details = reactive({ phone: "", birthdate: "", website: "", locale: "", bio: "", ...rest });
const place = reactive({ street: "", locality: "", region: "", postalCode: "", country: "", ...address });
const languages = [
  { label: "Sin indicar", value: "" }, { label: "Español", value: "es" }, { label: "Català", value: "ca" }, { label: "Galego", value: "gl" },
  { label: "Euskara", value: "eu" }, { label: "English", value: "en" }, { label: "Français", value: "fr" }, { label: "Português", value: "pt" },
  { label: "Deutsch", value: "de" }, { label: "Italiano", value: "it" }, { label: "العربية", value: "ar" },
];

const saveProfile = () => run("profile", async () => {
  const result = await withIdentityCheck(() => identityApi<{ user?: Account; signedOut?: boolean }>("/api/account/profile", { method: "PATCH", body: { ...profile } }));
  if (!result) return;
  if (result.signedOut) { location.assign("/login?updated=1"); return; }
  if (result.user) emit("changed", result.user);
  notify("Nombre actualizado");
});

const saveDetails = () => run("details", async () => {
  const result = await identityApi<{ details: AccountDetails }>("/api/account/details", { method: "PUT", body: { ...details, address: { ...place } } });
  emit("changed", { ...props.account, details: result.details });
  notify("Información guardada");
});

const changePicture = (event: Event) => run("picture", async () => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const body = new FormData();
  body.set("file", await prepareProfilePicture(file), "foto");
  const result = await identityApi<{ picture: string | null }>("/api/account/picture", { method: "POST", body });
  emit("changed", { ...props.account, picture: result.picture });
  notify("Foto actualizada");
});

const removePicture = () => run("picture", async () => {
  await identityApi("/api/account/picture", { method: "DELETE" });
  emit("changed", { ...props.account, picture: null });
  notify("Foto eliminada");
});
</script>

<template>
  <header class="page-head"><div><h1>Información personal</h1><p>Las aplicaciones solo ven los datos que les permites al conectarte.</p></div></header>
  <div class="stack stack--split">
    <section class="sheet" aria-labelledby="profile-title">
      <div class="sheet-head"><div><h2 id="profile-title">Nombre y acceso</h2></div></div>
      <div class="photo">
        <Avatar :src="account.picture ?? undefined" :label="account.displayName" size="xl" />
        <div class="photo-actions">
          <Button variant="outline" color="secondary" :prefix-icon="Upload" :loading="busy === 'picture'" @click="picker?.click()">Cambiar foto</Button>
          <Button v-if="account.picture" variant="outline" color="secondary" :prefix-icon="Trash2" :disabled="Boolean(busy)" @click="removePicture">Quitar</Button>
          <input ref="picker" class="sr-only" type="file" accept="image/png,image/jpeg,image/webp" tabindex="-1" aria-label="Elegir foto" @change="changePicture" />
        </div>
        <p class="small muted">JPG, PNG o WebP.</p>
      </div>
      <form class="sheet-body form-grid" @submit.prevent="saveProfile">
        <Input id="first-name" v-model="profile.firstName" label="Nombre" autocomplete="given-name" maxlength="80" required />
        <Input id="last-name" v-model="profile.lastName" label="Primer apellido" autocomplete="family-name" maxlength="80" required />
        <Input id="second-last-name" v-model="profile.secondLastName" label="Segundo apellido (opcional)" autocomplete="additional-name" maxlength="80" />
        <Input id="username" v-model="profile.username" label="Usuario" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" required />
        <Input id="email" v-model="profile.email" class="span" label="Correo electrónico" type="email" autocomplete="email" hint="Si cambias el usuario o el correo, tendrás que volver a entrar en todos tus dispositivos." maxlength="320" required />
        <div class="form-actions"><Button type="submit" :loading="busy === 'profile'">Guardar cambios</Button></div>
      </form>
    </section>

    <section class="sheet" aria-labelledby="details-title">
      <div class="sheet-head"><div><h2 id="details-title">Más sobre ti</h2><p>Todo es opcional. Sirve para no repetir estos datos en cada servicio.</p></div></div>
      <form class="sheet-body form-grid" @submit.prevent="saveDetails">
        <Input id="phone" v-model="details.phone" label="Teléfono" placeholder="+34 600 000 000" inputmode="tel" autocomplete="tel" maxlength="24" />
        <Input id="birthdate" v-model="details.birthdate" label="Fecha de nacimiento" type="date" autocomplete="bday" />
        <Select id="locale" v-model="details.locale" label="Idioma" :options="languages" />
        <Input id="website" v-model="details.website" label="Sitio web" placeholder="https://" inputmode="url" autocomplete="url" maxlength="300" />
        <Textarea id="bio" v-model="details.bio" class="span" label="Descripción" :rows="3" :maxlength="280" />
        <div class="form-section"><h3>Dirección</h3></div>
        <Input id="street" v-model="place.street" class="span" label="Calle y número" autocomplete="street-address" maxlength="200" />
        <Input id="postal-code" v-model="place.postalCode" label="Código postal" autocomplete="postal-code" maxlength="20" />
        <Input id="locality" v-model="place.locality" label="Ciudad" autocomplete="address-level2" maxlength="100" />
        <Input id="region" v-model="place.region" label="Provincia" autocomplete="address-level1" maxlength="100" />
        <Input id="country" v-model="place.country" label="País" autocomplete="country-name" maxlength="100" />
        <div class="form-actions"><Button type="submit" :loading="busy === 'details'">Guardar información</Button></div>
      </form>
    </section>
  </div>
</template>
