<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from "vue";
import { ArrowRightLeft, ChevronRight, KeyRound, UserRoundPlus } from "@lucide/vue";
import AppMark from "@/components/ui/AppMark.vue";
import Avatar from "@/components/ui/Avatar.vue";
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import InputOTP from "@/components/ui/InputOTP.vue";
import Spinner from "@/components/ui/Spinner.vue";
import AuthFrame from "./AuthFrame.vue";
import PasswordField from "./PasswordField.vue";
import { errorText, safePath } from "@/lib/format";
import { IdentityApiError, identityApi } from "@/lib/identity-api";
import { passkeyAutofillSupported, passkeysSupported, signInWithPasskey, wasDismissed, type SignInResult } from "@/lib/passkeys";
import { isPreviewMode } from "@/lib/preview-mode";

interface Context {
  requested: boolean; name: string; domain: string; logo: string | null; loginHint?: string;
  account?: { displayName: string; email: string; picture: string | null; next: string } | null;
}

type Stage = "loading" | "choose" | "credentials" | "code";
const stage = ref<Stage>("loading");
const context = ref<Context | null>(null);
const identifier = ref("");
const password = ref("");
const code = ref("");
const useBackupCode = ref(false);
const busy = ref<"" | "password" | "passkey" | "code">("");
const error = ref("");
const notice = ref("");
const passkeys = ref(false);
/** Only /login resumes what an app asked for; the home page always opens the person's own account. */
const resumes = ref(false);

const title = computed(() => stage.value === "code" ? "Confirma que eres tú" : stage.value === "choose" ? "Elige una cuenta" : "Inicia sesión");
const registerLink = computed(() => context.value?.requested && resumes.value ? "/registro?continue=1" : "/registro");

onMounted(async () => {
  const query = new URLSearchParams(location.search);
  resumes.value = location.pathname.replace(/\/+$/, "") === "/login";
  passkeys.value = passkeysSupported();
  if (query.get("updated") === "1") notice.value = "Cambios guardados. Entra otra vez para seguir.";
  try { context.value = await identityApi<Context>("/api/auth/continue"); } catch { /* The form works without it. */ }
  if (context.value?.requested && resumes.value) identifier.value = context.value.loginHint ?? "";
  if (isPreviewMode() && query.get("preview_state") === "mfa") stage.value = "code";
  else await show(context.value?.account ? "choose" : "credentials");
});

async function show(next: Stage) {
  error.value = "";
  stage.value = next;
  await nextTick();
  const target = { loading: "", choose: "", credentials: identifier.value ? "login-password" : "login-identifier", code: "login-code" }[next];
  if (target) document.getElementById(target)?.focus({ preventScroll: true });
  if (next === "credentials") void offerSavedPasskeys();
}

/** Lets the browser list saved passkeys inside the username field, before anything is typed. */
async function offerSavedPasskeys() {
  if (isPreviewMode() || !passkeys.value || !await passkeyAutofillSupported()) return;
  try { finish(await signInWithPasskey(resumes.value, true)); }
  catch (cause) { if (cause instanceof IdentityApiError && !busy.value) error.value = cause.message; }
}

function finish(result: SignInResult) {
  password.value = "";
  if (result.requiresMfa) { busy.value = ""; void show("code"); return; }
  location.assign(result.requiresMfaSetup ? "/configurar-2fa" : safePath(result.next, "/cuenta"));
}

async function attempt(kind: "password" | "passkey" | "code", action: () => Promise<SignInResult>, fallback: string) {
  if (busy.value) return;
  error.value = "";
  busy.value = kind;
  try { finish(await action()); }
  catch (cause) {
    busy.value = "";
    if (wasDismissed(cause)) return;
    error.value = errorText(cause, fallback);
    if (kind === "code") code.value = "";
  }
}

function submitPassword() {
  if (!identifier.value.trim() || !password.value) { error.value = "Escribe tu usuario o correo y tu contraseña."; return; }
  void attempt("password", () => identityApi<SignInResult>("/api/auth/login", {
    method: "POST", body: { identifier: identifier.value.trim(), password: password.value, continueAuthorization: resumes.value },
  }), "No se pudo iniciar sesión.");
}

const submitPasskey = () => attempt("passkey", () => signInWithPasskey(resumes.value), "No se pudo usar la llave de acceso.");
const submitCode = () => attempt("code", () => identityApi<SignInResult>("/api/auth/mfa/verify", { method: "POST", body: { code: code.value.trim() } }), "No se pudo comprobar el código.");
function switchCode() { useBackupCode.value = !useBackupCode.value; code.value = ""; void show("code"); }
</script>

<template>
  <AuthFrame :title="title">
    <template v-if="context?.requested && resumes" #mark>
      <div class="link-pair" aria-hidden="true">
        <span class="brand-tile"><img src="/images/karmancos-id-mark.png" alt="" /></span><ArrowRightLeft :size="18" /><AppMark :name="context.name" :logo="context.logo" />
      </div>
    </template>
    <template #lead>
      <template v-if="stage === 'code'">Abre tu aplicación de autenticación para terminar de entrar.</template>
      <template v-else-if="context?.requested && resumes">para continuar en <strong>{{ context.name }}</strong></template>
      <template v-else>Entra en todos los servicios Karmancos con la misma cuenta.</template>
    </template>

    <div v-if="stage === 'loading'" class="auth-wait"><Spinner label="Preparando el acceso" color="primary" /></div>

    <div v-else-if="stage === 'choose' && context?.account" class="auth-form">
      <div class="account-choice">
        <a :href="safePath(context.account.next, '/cuenta')">
          <Avatar :src="context.account.picture ?? undefined" :label="context.account.displayName" />
          <div><strong>{{ context.account.displayName }}</strong><small>{{ context.account.email }}</small></div>
          <ChevronRight :size="18" aria-hidden="true" />
        </a>
        <button type="button" @click="show('credentials')">
          <span class="round-icon"><UserRoundPlus :size="19" aria-hidden="true" /></span>
          <div><strong>Usar otra cuenta</strong></div>
        </button>
      </div>
    </div>

    <form v-else-if="stage === 'credentials'" class="auth-form" novalidate @submit.prevent="submitPassword">
      <p v-if="notice" class="notice notice--good" role="status">{{ notice }}</p>
      <Input id="login-identifier" v-model="identifier" label="Usuario o correo" autocomplete="username webauthn" autocapitalize="none" spellcheck="false" required />
      <PasswordField id="login-password" v-model="password" label="Contraseña" autocomplete="current-password" />
      <p v-if="error" class="notice notice--bad" role="alert">{{ error }}</p>
      <Button class="wide" type="submit" :loading="busy === 'password'" :disabled="Boolean(busy)">Iniciar sesión</Button>
      <template v-if="passkeys">
        <div class="auth-or">o</div>
        <Button class="wide" variant="outline" color="secondary" :prefix-icon="KeyRound" :loading="busy === 'passkey'" :disabled="Boolean(busy)" @click="submitPasskey">Entrar con una llave de acceso</Button>
      </template>
      <div class="auth-row"><a :href="registerLink">Crear cuenta</a><a href="/recuperar-cuenta">No recuerdo mi contraseña</a></div>
    </form>

    <form v-else-if="stage === 'code'" class="auth-form" @submit.prevent="submitCode">
      <Input v-if="useBackupCode" id="login-code" v-model="code" label="Código de respaldo" hint="Uno de los que guardaste al activar la verificación. Cada uno sirve una vez." autocomplete="off" autocapitalize="characters" spellcheck="false" required />
      <InputOTP v-else id="login-code" v-model="code" label="Código de seis cifras" :length="6" size="lg" grouped fluid required @complete="submitCode" />
      <p v-if="error" class="notice notice--bad" role="alert">{{ error }}</p>
      <Button class="wide" type="submit" :loading="busy === 'code'" :disabled="Boolean(busy) || !code.trim()">Confirmar</Button>
      <Button v-if="passkeys" class="wide" variant="outline" color="secondary" :prefix-icon="KeyRound" :loading="busy === 'passkey'" :disabled="Boolean(busy)" @click="submitPasskey">Usar una llave de acceso</Button>
      <div class="auth-row">
        <button class="text-button" type="button" @click="switchCode">{{ useBackupCode ? "Usar la aplicación" : "Usar un código de respaldo" }}</button>
        <button class="text-button" type="button" @click="show('credentials')">Volver</button>
      </div>
    </form>
  </AuthFrame>
</template>
