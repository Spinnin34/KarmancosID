export type Scheme = "system" | "light" | "dark";

export function currentScheme(): Scheme {
  const value = document.documentElement.dataset.scheme;
  return value === "light" || value === "dark" ? value : "system";
}

export function applyScheme(scheme: Scheme) {
  if (scheme === "system") delete document.documentElement.dataset.scheme;
  else document.documentElement.dataset.scheme = scheme;
  try {
    if (scheme === "system") localStorage.removeItem("karmancos-scheme");
    else localStorage.setItem("karmancos-scheme", scheme);
  } catch { /* The choice still applies to this page. */ }
}
