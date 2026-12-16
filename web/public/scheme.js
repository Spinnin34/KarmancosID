// Runs before the first paint, so the page never flashes the wrong colours.
(() => {
  const root = document.documentElement;
  try {
    const scheme = localStorage.getItem("karmancos-scheme");
    if (scheme === "light" || scheme === "dark") root.dataset.scheme = scheme;
  } catch { /* Storage can be blocked; the system preference applies. */ }
  if (root.dataset.previewAllowed !== "true") return;
  try {
    if (new URLSearchParams(location.search).get("preview") === "1") sessionStorage.setItem("karmancos-id-preview", "1");
    if (sessionStorage.getItem("karmancos-id-preview") === "1") root.dataset.previewActive = "true";
  } catch { /* Preview is a local tool only. */ }
})();
