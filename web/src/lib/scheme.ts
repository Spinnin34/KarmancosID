/** Dark is how Karmancos looks; light and "same as the device" are choices. */
export type Scheme = "dark" | "light" | "system";

export function currentScheme(): Scheme {
  const value = document.documentElement.dataset.scheme;
  return value === "light" || value === "system" ? value : "dark";
}

export function applyScheme(scheme: Scheme) {
  try {
    if (scheme === "dark") localStorage.removeItem("karmancos-scheme");
    else localStorage.setItem("karmancos-scheme", scheme);
  } catch { /* The choice still applies to this page. */ }
  const paint = () => {
    if (scheme === "dark") delete document.documentElement.dataset.scheme;
    else document.documentElement.dataset.scheme = scheme;
  };
  // The choice is saved above, so leaving the page halfway through the fade does not lose it.
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) paint();
  else document.startViewTransition(paint);
}
