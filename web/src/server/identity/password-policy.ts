const COMMON_PASSWORD_PARTS = ["password", "contrasena", "contraseña", "qwerty", "123456", "letmein", "iloveyou", "teamo", "admin", "welcome", "karmancos", "abcdef", "111111", "000000"];

/** The usual sign-up rules, plus a check for passwords that meet them and are still trivial to guess. Keep the hint in PasswordField.vue in step. */
export function passwordProblem(password: string, identity: { username?: string; email?: string } = {}): string | null {
  if (password.length < 8 || password.length > 128) return "La contraseña debe tener entre 8 y 128 caracteres.";
  if (!/\p{Lu}/u.test(password) || !/\p{Ll}/u.test(password) || !/\d/.test(password)) {
    return "La contraseña debe incluir una mayúscula, una minúscula y un número.";
  }
  const normalized = password.toLocaleLowerCase("es");
  if (new Set(normalized).size < 5) return "La contraseña repite demasiado los mismos caracteres.";
  let remainder = normalized;
  const personal = [identity.username, identity.email?.split("@", 1)[0]]
    .map((part) => part?.trim().toLocaleLowerCase("es") ?? "")
    .filter((part) => part.length >= 4);
  for (const part of [...personal, ...COMMON_PASSWORD_PARTS]) remainder = remainder.replaceAll(part, "");
  if (remainder.replace(/[^\p{L}\p{N}]/gu, "").length < 4) {
    return "Esa contraseña es fácil de adivinar. Evita tu usuario, tu correo y palabras comunes.";
  }
  return null;
}
