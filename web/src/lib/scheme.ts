/** Dark is how Karmancos looks; light and "same as the device" are choices. */
export type Scheme = "dark" | "light" | "system";

export function currentScheme(): Scheme {
  const value = document.documentElement.dataset.scheme;
  return value === "light" || value === "system" ? value : "dark";
}

export function applyScheme(scheme: Scheme) {
  if (scheme === "dark") delete document.documentElement.dataset.scheme;
  else document.documentElement.dataset.scheme = scheme;
  try {
    if (scheme === "dark") localStorage.removeItem("karmancos-scheme");
    else localStorage.setItem("karmancos-scheme", scheme);
  } catch { /* The choice still applies to this page. */ }
}
