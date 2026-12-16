<script setup lang="ts">
import { ChevronRight } from "@lucide/vue";

const consent = "client_id=demo-client&state=preview&scope=openid%20profile%20email%20data";
const groups = [
  { title: "Acceso", pages: [
    ["Elegir cuenta", "/login?preview=1&preview_state=account"], ["Iniciar sesión", "/login?preview=1"], ["Segundo paso", "/login?preview=1&preview_state=mfa"],
    ["Crear cuenta", "/registro?preview=1"], ["Recuperar acceso", "/recuperar-cuenta?preview=1"], ["Configurar dos pasos", "/configurar-2fa?preview=1"],
    ["Permiso de aplicación", `/consent?preview=1&${consent}`], ["Permiso, textos largos", `/consent?preview=1&preview_state=long&${consent}`], ["Permiso, solicitud incompleta", "/consent?preview=1"],
  ] },
  { title: "Cuenta", pages: [
    ["Inicio", "/cuenta?preview=1#home"], ["Información personal", "/cuenta?preview=1#personal"], ["Seguridad", "/cuenta?preview=1#security"], ["Dispositivos", "/cuenta?preview=1#devices"],
    ["Aplicaciones", "/cuenta?preview=1#apps"], ["Datos y privacidad", "/cuenta?preview=1#data"], ["Mis integraciones", "/cuenta?preview=1#integrations"], ["Sin contenido", "/cuenta?preview=1&preview_state=empty#apps"],
  ] },
  { title: "Administración", pages: [
    ["Resumen", "/admin?preview=1#overview"], ["Solicitudes", "/admin?preview=1#applications"], ["Aplicaciones", "/admin?preview=1#clients"], ["Cuentas", "/admin?preview=1#users"],
    ["Sesiones", "/admin?preview=1#sessions"], ["Actividad", "/admin?preview=1#activity"], ["Sin contenido", "/admin?preview=1&preview_state=empty#overview"], ["Error", "/admin?preview=1&preview_state=error#overview"],
  ] },
  { title: "Desarrolladores", pages: [["Documentación y solicitud", "/desarrolladores?preview=1"], ["Solicitud enviada", "/desarrolladores?preview=1&preview_state=submitted#solicitar"]] },
];
</script>

<template>
  <main class="preview-catalog">
    <header class="page-head"><div><h1>Pantallas de Karmancos ID</h1><p>Con datos de ejemplo. Los cambios se descartan al recargar.</p></div></header>
    <section v-for="group in groups" :key="group.title" class="preview-group">
      <h2>{{ group.title }}</h2>
      <div class="sheet"><a v-for="[title, href] in group.pages" :key="href" class="row row--slim row-link" :href="href"><span class="row-main">{{ title }}</span><ChevronRight class="row-icon" :size="18" aria-hidden="true" /></a></div>
    </section>
  </main>
</template>
