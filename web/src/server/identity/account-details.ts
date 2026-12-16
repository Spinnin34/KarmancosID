import { HttpError, type AccountDetails } from "./types";

function optionalText(value: unknown, max: number, label: string): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== "string") throw new HttpError(400, "Revisa los datos enviados.");
  const text = value.trim();
  if (text.length > max) throw new HttpError(400, `${label} debe tener ${max} caracteres o menos.`);
  return text || undefined;
}

export function parseAccountDetails(input: Record<string, unknown>): AccountDetails {
  const phone = optionalText(input.phone, 24, "El teléfono")?.replace(/[\s().-]/g, "");
  if (phone && !/^\+[1-9]\d{6,14}$/.test(phone)) throw new HttpError(400, "Escribe el teléfono con prefijo internacional, por ejemplo +34 600 000 000.");

  const birthdate = optionalText(input.birthdate, 10, "La fecha de nacimiento");
  if (birthdate) {
    const parsed = new Date(`${birthdate}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthdate) || Number.isNaN(parsed.getTime())
      || parsed.toISOString().slice(0, 10) !== birthdate || parsed.getTime() > Date.now() || parsed.getUTCFullYear() < 1900) {
      throw new HttpError(400, "Escribe una fecha de nacimiento válida.");
    }
  }

  let website = optionalText(input.website, 300, "El sitio web");
  if (website) {
    try {
      const url = new URL(website);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("unsupported");
      website = url.href;
    } catch { throw new HttpError(400, "El sitio web debe empezar por https://."); }
  }

  const locale = optionalText(input.locale, 12, "El idioma");
  if (locale && !/^[a-z]{2,3}(-[A-Z]{2})?$/.test(locale)) throw new HttpError(400, "Elige un idioma válido.");

  const bio = optionalText(input.bio, 280, "La descripción");
  const rawAddress = input.address && typeof input.address === "object" && !Array.isArray(input.address)
    ? input.address as Record<string, unknown> : {};
  const address = compact({
    street: optionalText(rawAddress.street, 200, "La dirección"),
    locality: optionalText(rawAddress.locality, 100, "La ciudad"),
    region: optionalText(rawAddress.region, 100, "La provincia"),
    postalCode: optionalText(rawAddress.postalCode, 20, "El código postal"),
    country: optionalText(rawAddress.country, 100, "El país"),
  });
  return compact({ phone, birthdate, website, locale, bio, address: Object.keys(address).length ? address : undefined });
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}
