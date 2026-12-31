import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { expect, test, type Page } from "@playwright/test";

const DEMO = "http://localhost:4398";
const PASSWORD = "Una frase larga de prueba 1";
// Without this API the pages never offer passkeys, so no system dialog can open on the machine running the tests.
test.beforeEach(({ context }) => context.addInitScript(() => { Reflect.deleteProperty(window, "PublicKeyCredential"); }));

let sequence = 0;
const username = () => `persona${Date.now().toString(36)}${sequence++}`;

async function register(page: Page, name = username()) {
  await page.getByRole("textbox", { name: "Nombre", exact: true }).fill("Alba");
  await page.getByLabel("Apellido").fill("Serrano");
  await page.getByLabel("Usuario").fill(name);
  await page.getByLabel("Correo electrónico").fill(`${name}@example.test`);
  await page.locator("input[type=password]").fill(PASSWORD);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  return name;
}

test("a new account opens the personal area, signs out and signs back in", async ({ page }) => {
  await page.goto("/registro");
  const name = await register(page);
  await expect(page.getByRole("heading", { name: "Alba Serrano" })).toBeVisible();
  await page.getByRole("button", { name: /Menú de la cuenta/ }).click();
  await page.getByRole("menuitem", { name: "Cerrar sesión" }).click();
  await expect(page.getByRole("heading", { name: "Inicia sesión" })).toBeVisible();
  await page.getByLabel("Usuario o correo").fill(name);
  await page.locator("input[type=password]").fill("no es esta");
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page.getByRole("alert")).toHaveText("El usuario o la contraseña no son correctos.");
  await page.locator("input[type=password]").fill(PASSWORD);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page).toHaveURL(/\/cuenta/);
});

for (const route of ["/", "/isolated"]) {
  test(`an app signs a person in through the popup from ${route}`, async ({ page }) => {
    await page.goto(DEMO + route);
    const opened = page.waitForEvent("popup");
    await page.getByRole("button", { name: /Karmancos/ }).click();
    const popup = await opened;
    await expect(popup.getByRole("heading", { name: "Inicia sesión" })).toBeVisible();
    await expect(popup.getByText("para continuar en Cuaderno")).toBeVisible();
    await popup.getByRole("link", { name: "Crear cuenta" }).click();
    await expect(popup.getByText("para continuar en Cuaderno")).toBeVisible();
    await register(popup);
    await expect(popup.getByRole("heading", { name: "Cuaderno quiere acceder a tu cuenta" })).toBeVisible();
    await popup.getByRole("checkbox", { name: /Correo electrónico/ }).uncheck();
    await popup.getByRole("button", { name: "Permitir" }).click();
    await expect(page.locator("#result")).toContainText("Hola, Alba Serrano");
    await expect(page.locator("#result")).not.toContainText("email");
    expect(popup.isClosed()).toBe(true);

    await page.reload();
    await expect(page.locator("#result")).toContainText("Sesión recuperada: Alba Serrano");

    // What the app stored is visible and removable from the account.
    await page.goto("/cuenta#data");
    await expect(page.getByText("Última visita")).toBeVisible();
    await page.getByRole("button", { name: "Borrar Última visita" }).click();
    await page.getByRole("button", { name: "Borrar dato" }).click();
    await expect(page.getByText("Ninguna aplicación ha guardado datos")).toBeVisible();
  });
}

test("cancelling the permission returns a refusal to the app", async ({ page }) => {
  await page.goto("/registro");
  await register(page);
  await expect(page).toHaveURL(/\/cuenta/);
  await page.goto(DEMO);
  const opened = page.waitForEvent("popup");
  await page.getByRole("button", { name: /Karmancos/ }).click();
  await (await opened).getByRole("button", { name: "Cancelar" }).click();
  await expect(page.locator("#result")).toContainText("access_denied");
});

test("select_account offers the open session before asking for a password", async ({ page }) => {
  await page.goto("/registro");
  await register(page);
  await expect(page).toHaveURL(/\/cuenta/);
  await page.goto(`${DEMO}/?prompt=select_account`);
  const opened = page.waitForEvent("popup");
  await page.getByRole("button", { name: /Karmancos/ }).click();
  const popup = await opened;
  await popup.getByRole("link", { name: /Alba Serrano/ }).click();
  await popup.getByRole("button", { name: "Permitir" }).click();
  await expect(page.locator("#result")).toContainText("Hola, Alba Serrano");
});

test("personal details are saved and the account can be deleted", async ({ page }) => {
  await page.goto("/registro");
  const name = await register(page);
  await page.getByRole("link", { name: "Información personal" }).click();
  await page.getByLabel("Ciudad").fill("Valencia");
  await page.getByRole("button", { name: "Guardar información" }).click();
  await expect(page.getByText("Información guardada")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Ciudad")).toHaveValue("Valencia");
  await page.goto("/cuenta#data");
  await page.getByRole("button", { name: "Eliminar", exact: true }).click();
  await page.getByLabel(`Escribe ${name} para confirmar`).fill(name);
  await page.getByRole("button", { name: "Eliminar cuenta para siempre" }).click();
  await expect(page.getByRole("heading", { name: "Inicia sesión" })).toBeVisible();
});

test("a full-size phone photo and a WebP can be used as the profile picture", async ({ page }) => {
  await page.goto("/registro");
  await register(page);
  await page.getByRole("link", { name: "Información personal" }).click();
  const photo = page.locator(".photo");
  await expect(photo.getByRole("button", { name: "Cambiar foto" })).toBeVisible();
  const noise = (width: number, height: number) => sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } });
  const phone = await noise(4200, 3000).jpeg({ quality: 80 }).toBuffer();
  expect(phone.length).toBeGreaterThan(2 * 1024 * 1024);
  let previous = "";
  for (const file of [
    { name: "movil.jpg", mimeType: "image/jpeg", buffer: phone },
    { name: "dibujo.webp", mimeType: "image/webp", buffer: await noise(300, 200).webp().toBuffer() },
  ]) {
    await photo.getByLabel("Elegir foto").setInputFiles(file);
    const image = photo.locator("img");
    await expect(image).not.toHaveAttribute("src", previous);
    await expect(photo.locator("[data-load-state=loaded]")).toBeVisible();
    previous = (await image.getAttribute("src"))!;
  }
});

test("the search lands on the setting and the theme choice survives a reload", async ({ page }) => {
  await page.goto("/registro");
  await register(page);
  await expect(page.getByRole("heading", { name: "Alba Serrano" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox")).toBeFocused();
  await page.getByRole("combobox", { name: "Qué quieres hacer" }).fill("contrasena cambiar");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Acceso y contraseña" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cambiar contraseña" })).toBeInViewport();
  await page.getByRole("button", { name: /Menú de la cuenta/ }).click();
  await page.getByRole("menuitemradio", { name: "Claro" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
});

test("a phone reaches every section from the bottom bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/cuenta?preview=1");
  const tabs = page.getByRole("navigation", { name: "Accesos principales" });
  await tabs.getByRole("link", { name: "Apps" }).click();
  await page.getByRole("button", { name: "Gestionar Atlas Workspace" }).click();
  await page.getByRole("checkbox", { name: /Correo electrónico/ }).uncheck();
  await page.getByRole("button", { name: "Guardar permisos" }).click();
  await expect(page.getByText("Permisos guardados.")).toBeVisible();
  await tabs.getByRole("button", { name: "Menú" }).click();
  await page.getByRole("link", { name: "Dispositivos" }).click();
  await expect(page.getByRole("heading", { name: "Dispositivos" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Tu cuenta" })).toBeHidden();
});

test("an administrator must finish two-step verification before the console opens", async ({ page, browser }) => {
  await page.goto("/");
  await page.getByLabel("Usuario o correo").fill("admin@example.test");
  await page.locator("input[type=password]").fill("consola-local-de-pruebas");
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page.getByRole("heading", { name: "Protege tu acceso" })).toBeVisible();
  await expect(page.getByRole("img", { name: /Código QR/ })).toBeVisible();
  expect((await page.request.get("/api/admin/overview")).status()).toBe(403);
  await page.getByText("No puedo escanearlo").click();
  const secret = await page.locator("details code").innerText();
  await page.getByLabel("Código de seis cifras").fill(await totp(secret));
  await expect(page.getByRole("heading", { name: "Guarda estos códigos" })).toBeVisible();
  await page.getByRole("button", { name: "Ya los he guardado" }).click();
  await expect(page.getByRole("heading", { name: "Resumen" })).toBeVisible();

  await page.getByRole("link", { name: "Aplicaciones" }).click();
  await page.getByRole("button", { name: "Añadir aplicación" }).click();
  await page.getByRole("textbox", { name: "Nombre", exact: true }).fill("Tienda");
  await page.getByLabel("Direcciones de retorno").fill("https://tienda.example.test/callback");
  await page.getByRole("button", { name: "Crear aplicación" }).click();
  const dialog = page.getByRole("dialog", { name: "Tienda" });
  await expect(dialog.getByText(/^kmc_/)).toBeVisible();

  // The logo is stored here, not fetched from the app, so it comes back from this site as a square PNG.
  const wide = await sharp(randomBytes(600 * 200 * 3), { raw: { width: 600, height: 200, channels: 3 } }).png().toBuffer();
  await dialog.getByLabel("Elegir logotipo").setInputFiles({ name: "marca.png", mimeType: "image/png", buffer: wide });
  const mark = dialog.locator(".photo .monogram img");
  await expect(mark).toBeVisible();
  const source = (await mark.getAttribute("src"))!;
  expect(source).toMatch(/^\/api\/public\/clients\/[^/]+\/logo\?v=\d+$/);
  const served = await page.request.get(source);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toBe("image/png");
  const stored = await sharp(await served.body()).metadata();
  expect([stored.width, stored.height]).toEqual([256, 256]);
  // The listing leaves the bytes in the database and still points at them.
  const listed: { name: string; logo: string | null }[] = await (await page.request.get("/api/admin/clients")).json();
  expect(listed.find((entry) => entry.name === "Tienda")?.logo).toBe(source);

  // The server asks an administrator who signed in a while ago to confirm it is them: giving up changes nothing.
  let stale = 2;
  await page.route("**/api/admin/clients/*/logo", async (route) => {
    if (route.request().method() !== "DELETE" || stale-- <= 0) return route.continue();
    await route.fulfill({ status: 403, json: { message: "Confirma que eres tú para continuar.", code: "reauthentication_required" } });
  });
  const check = page.getByRole("dialog", { name: "Confirma que eres tú" });
  await dialog.getByRole("button", { name: "Quitar" }).click();
  await expect(check).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(check).toBeHidden();
  await expect(mark).toBeVisible();
  await dialog.getByRole("button", { name: "Quitar" }).click();
  await check.locator("input[type=password]").fill("consola-local-de-pruebas");
  await check.getByRole("button", { name: "Continuar" }).click();
  await expect(dialog.locator(".photo .monogram img")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // A password the sign-up form would refuse, set by the administrator and used to sign in.
  const visitor = await browser.newContext();
  await visitor.addInitScript(() => { Reflect.deleteProperty(window, "PublicKeyCredential"); });
  const theirs = await visitor.newPage();
  await theirs.goto("/registro");
  const name = await register(theirs);
  await expect(theirs).toHaveURL(/\/cuenta/);
  await page.getByRole("link", { name: "Cuentas" }).click();
  await page.getByLabel("Buscar", { exact: true }).fill(name);
  await page.locator(".row", { hasText: `@${name}` }).getByRole("button", { name: "Gestionar a Alba Serrano" }).click();
  const account = page.getByRole("dialog", { name: "Alba Serrano", exact: true });
  await account.getByLabel("Contraseña nueva").fill("1");
  await account.getByRole("button", { name: "Cambiar contraseña" }).click();
  await page.getByRole("dialog", { name: /Cambiar la contraseña de/ }).getByRole("button", { name: "Cambiar contraseña" }).click();
  await expect(page.getByText("Contraseña de Alba Serrano cambiada")).toBeVisible();
  await theirs.goto("/login");
  await theirs.getByLabel("Usuario o correo").fill(name);
  await theirs.locator("input[type=password]").fill("1");
  await theirs.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(theirs.getByRole("heading", { name: "Alba Serrano" })).toBeVisible();
  await visitor.close();
});

test("a confirmation opens above the dialog that asked for it, and Escape closes one at a time", async ({ page }) => {
  await page.goto("/admin?preview=1#users");
  await page.getByRole("button", { name: "Gestionar a Daniel" }).click();
  const account = page.locator("#user-dialog");
  const question = page.locator("#confirm-dialog");
  for (const action of ["Crear código de recuperación", "Dar administración", "Bloquear cuenta"]) {
    await account.getByRole("button", { name: action }).click();
    // A real click: it fails if anything covers the button.
    await question.getByRole("button", { name: "Cancelar" }).last().click();
    await expect(question).toBeHidden();
  }
  await account.getByRole("button", { name: "Crear código de recuperación" }).click();
  await question.getByRole("button", { name: "Crear código" }).click();
  await expect(account.getByText("PRVW-6K2M-9T4A")).toBeVisible();
  await account.getByRole("button", { name: "Bloquear cuenta" }).click();
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toBeHidden();
  await expect(account).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(account).toBeHidden();
  await expect(page.getByRole("button", { name: "Gestionar a Daniel" })).toBeFocused();
});

test("an app sends the person to sign out and gets them back", async ({ page }) => {
  await page.goto("/registro");
  await register(page);
  await expect(page).toHaveURL(/\/cuenta/);
  await page.goto("/connect/logout");
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page.getByRole("heading", { name: "Inicia sesión" })).toBeVisible();
});

test("visitors can check who runs the site, and models find the guide", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Seguridad" }).click();
  await expect(page.getByRole("heading", { name: "Si tu antivirus la bloquea" })).toBeVisible();
  await page.getByRole("link", { name: "Privacidad" }).click();
  await expect(page.getByRole("heading", { name: "Qué guarda Karmancos ID" })).toBeVisible();
  for (const path of ["/llms.txt", "/llms-full.txt", "/.well-known/security.txt"]) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/plain");
  }
});

test("the developers page documents the integration and takes requests", async ({ page }) => {
  await page.goto("/desarrolladores");
  await page.getByLabel("Nombre de la aplicación").fill("Agenda");
  await page.getByLabel("Correo de contacto").fill("dev@example.test");
  await page.getByLabel("Qué hace y para qué necesita la cuenta").fill("Organiza reuniones.");
  await page.getByLabel("Direcciones de retorno").fill("https://agenda.example.test/callback");
  await page.getByRole("button", { name: "Enviar solicitud" }).click();
  await expect(page.getByText("Solicitud de Agenda enviada.")).toBeVisible();
});

for (const width of [320, 460, 900]) {
  test(`no page scrolls sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    const preview = ["/login?preview=1", "/registro?preview=1", "/consent?preview=1&client_id=demo-client&state=x&scope=profile%20data", "/desarrolladores?preview=1", "/seguridad?preview=1", "/privacidad?preview=1",
      ...["home", "personal", "security", "devices", "activity", "apps", "data", "integrations"].map((id) => `/cuenta?preview=1#${id}`),
      ...["overview", "applications", "clients", "users", "sessions", "activity"].map((id) => `/admin?preview=1#${id}`)];
    for (const path of preview) {
      await page.goto("about:blank");
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
    }
  });
}

/** RFC 6238, so the test plays the part of the authenticator app. */
async function totp(secret: string) {
  const bits = [...secret].map((char) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(char).toString(2).padStart(5, "0")).join("");
  const key = Uint8Array.from(bits.match(/.{8}/g) ?? [], (byte) => parseInt(byte, 2));
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(Date.now() / 30_000)));
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const digest = new DataView(await crypto.subtle.sign("HMAC", imported, counter.buffer));
  return String((digest.getUint32(digest.getUint8(19) & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
