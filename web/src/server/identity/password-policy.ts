const COMMON_PASSWORD_PARTS = ["password", "contrasena", "contraseña", "qwerty", "123456", "letmein", "iloveyou", "teamo", "admin", "welcome", "karmancos", "abcdef", "111111", "000000"];

/** Length does most of the work; this rejects the long passwords that are still trivial to guess. */
export function passwordProblem(password: string, identity: { username?: string; email?: string } = {}): string | null {
  if (password.length < 12 || password.length > 128) return "La contraseña debe tener entre 12 y 128 caracteres.";
  const normalized = password.toLocaleLowerCase("es");
  if (new Set(normalized).size < 5) return "La contraseña repite demasiado los mismos caracteres. Prueba con una frase.";
  let remainder = normalized;
  const personal = [identity.username, identity.email?.split("@", 1)[0]]
    .map((part) => part?.trim().toLocaleLowerCase("es") ?? "")
    .filter((part) => part.length >= 4);
  for (const part of [...personal, ...COMMON_PASSWORD_PARTS]) remainder = remainder.replaceAll(part, "");
  if (remainder.replace(/[^\p{L}\p{N}]/gu, "").length < 6) {
    return "Esa contraseña es fácil de adivinar. Evita tu usuario, tu correo y palabras comunes.";
  }
  return null;
}
