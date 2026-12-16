#!/usr/bin/env bash
set -euo pipefail
export KARMANCOS_CONTINUITY=1 GIT_TERMINAL_PROMPT=0
branch="${GIT_BRANCH:-main}"
git check-ref-format --branch "$branch" >/dev/null
(cd web && exec bun --env-file=/home/container/.env scripts/serve.mjs) &
app=$!
stop_app() {
  kill -TERM "$app" 2>/dev/null || true
  wait "$app" || true
}
trap 'stop_app; exit 0' INT TERM
ready=false
for attempt in {1..8}; do
  sleep 2
  kill -0 "$app"
  if bun --env-file=/home/container/.env -e '
    const root = "http://127.0.0.1:" + process.env.SERVER_PORT;
    const [health, page, discovery, keys] = await Promise.all(
      ["/api/health", "/login", "/.well-known/openid-configuration", "/oauth2/jwks"].map(path => fetch(root + path, {signal: AbortSignal.timeout(10000)}))
    );
    if (!health.ok || (await health.json()).database !== "reachable" || !page.ok ||
        (await discovery.json()).issuer !== process.env.KARMANCOS_ISSUER || !(await keys.json()).keys.length) process.exit(1);
  '; then
    ready=true
    break
  fi
done
if [[ "$ready" != true ]]; then
  stop_app
  exit 1
fi
echo "Karmancos ID HTTP + MongoDB + OIDC OK $(git rev-parse --short HEAD)"
while true; do
  for ((i=0; i<60; i++)); do
    sleep 1
    kill -0 "$app" 2>/dev/null || { wait "$app"; exit 1; }
  done
  ref=$(timeout 20 git ls-remote --exit-code origin "refs/heads/$branch") || continue
  current=$(git rev-parse HEAD)
  [[ "${ref%%[[:space:]]*}" != "$current" ]] || continue
  git fetch --no-tags --depth=1 origin "refs/heads/$branch" || continue
  next=$(git rev-parse FETCH_HEAD)
  [[ "$current" != "$next" ]] || continue
  temp=$(mktemp -d /home/container/.id-build.XXXXXXXX)
  if git archive "$next" | tar -x -C "$temp" &&
     (cd "$temp/web" && unset NODE_ENV && bun install --frozen-lockfile && PUBLIC_IDENTITY_ISSUER=https://id.karmancos.space bun --bun run build); then
    stop_app
    git checkout -B "$branch" "$next"
    mkdir "$temp/previous"
    mv web/dist web/node_modules "$temp/previous/"
    mv "$temp/web/dist" "$temp/web/node_modules" web/
    rm -rf -- "$temp"
    exec bash web/scripts/ptero.sh
  fi
  rm -rf -- "$temp"
  echo "Build failed, keeping the previous version."
done
