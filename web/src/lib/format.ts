const dateTime = new Intl.DateTimeFormat("es-ES", { dateStyle: "medium", timeStyle: "short" });
const dateOnly = new Intl.DateTimeFormat("es-ES", { dateStyle: "long" });
const relative = new Intl.RelativeTimeFormat("es-ES", { numeric: "auto" });

export const formatDateTime = (value: string) => dateTime.format(new Date(value));
export const formatDate = (value: string) => dateOnly.format(new Date(value));

export function formatRelative(value: string): string {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const distance = Math.abs(seconds);
  if (distance < 60) return "ahora mismo";
  if (distance < 3600) return relative.format(Math.round(seconds / 60), "minute");
  if (distance < 86_400) return relative.format(Math.round(seconds / 3600), "hour");
  if (distance < 30 * 86_400) return relative.format(Math.round(seconds / 86_400), "day");
  return formatDate(value);
}

export function initials(value: string): string {
  return value.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase("es")).join("") || "K";
}

export const errorText = (cause: unknown, fallback: string) => cause instanceof Error && cause.message ? cause.message : fallback;
export const lines = (value: string) => value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

/** Only same-site paths: the value comes from the server, but a navigation target is worth checking twice. */
export function safePath(value: unknown, fallback: string): string {
  return typeof value === "string" && /^\/(?![/\\])/.test(value) ? value : fallback;
}

export function downloadFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
