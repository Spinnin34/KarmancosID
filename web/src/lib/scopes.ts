import { AtSign, Cake, Database, Fingerprint, Info, MapPin, Phone, Share2, UserRound } from "@lucide/vue";
import type { Component } from "vue";

/** How each permission is explained to people, in consent, in the account and in the console. */
export const scopeInfo: Record<string, { title: string; description: string; icon: Component }> = {
  openid: { title: "Saber que eres tú", description: "Un identificador que solo sirve para este servicio.", icon: Fingerprint },
  profile: { title: "Nombre y foto", description: "Tu nombre, tu usuario y tu foto de perfil.", icon: UserRound },
  email: { title: "Correo electrónico", description: "La dirección de tu cuenta.", icon: AtSign },
  phone: { title: "Teléfono", description: "El número que guardaste en tu cuenta.", icon: Phone },
  address: { title: "Dirección", description: "La dirección postal que guardaste.", icon: MapPin },
  birthdate: { title: "Fecha de nacimiento", description: "El día, el mes y el año.", icon: Cake },
  about: { title: "Sobre ti", description: "Tu descripción, tu web y tu idioma.", icon: Info },
  data: { title: "Guardar sus datos en tu cuenta", description: "Solo ve lo que guarda este servicio. Puedes borrarlo cuando quieras.", icon: Database },
  "data.shared": { title: "Leer datos que comparten otras apps", description: "Lo que otros servicios marcaron como compartido en tu cuenta.", icon: Share2 },
};

export const scopeTitle = (scope: string) => scopeInfo[scope]?.title ?? scope;
