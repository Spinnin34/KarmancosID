# Karmancos ID en Pterodactyl

Usa un servidor privado con el Egg de GitHub y Bun 1.4.4. El repositorio se descarga en `/home/container/app`. Mantén las variables de producción en `/home/container/.env` y la base de datos en MongoDB. Conserva una copia cifrada de la configuración fuera del panel.

- Rama de despliegue — `main`
- Compilación — `cd web && unset NODE_ENV && bun install --frozen-lockfile && PUBLIC_IDENTITY_ISSUER=https://id.karmancos.space bun --bun run build`
- Inicio — `bash web/scripts/ptero.sh`
- Origen de la aplicación — `https://id.karmancos.space` en ambos campos de emisor del entorno.
- Túnel — usa HTTP hacia el puerto privado asignado. Conserva el nombre original del host y las cookies. Limita la entrada al proxy de confianza y desactiva la caché para las rutas de autenticación y API.

El script comprueba la web, MongoDB, Discovery y las claves públicas. Consulta la rama cada minuto y compila en una carpeta temporal antes de cambiar de versión. Las rutas dinámicas se sirven con Bun y los archivos de Astro se leen desde `web/dist/client`.

## Continuidad

El despliegue original de Vercel preparó copias autenticadas en `identity_continuity_v1`. No elimines esa colección ni cambies `KARMANCOS_MIGRATION_KEY_B64`. El comando de inicio habilita la lectura de las copias con `KARMANCOS_CONTINUITY=1`. El identificador se conserva para el mismo usuario y sector. Al renovar MFA o rotar el secreto de cliente, la nueva versión usa las claves específicas del nuevo servidor. Las copias anteriores solo se consultan si corresponde la misma referencia.

Antes del corte verifica `/api/health`, `/.well-known/openid-configuration`, `/oauth2/jwks`, el inicio de sesión real con MFA y el retorno de cada cliente. Actualiza el emisor de cada cliente cuando el nuevo hostname responda por HTTPS. El proveedor anterior conserva su último despliegue durante la transición. Evita altas y cambios de MFA simultáneos en ambos orígenes. Para revertir antes del corte, mantén los clientes apuntando al proveedor anterior. Si hay altas o cambios posteriores al corte, revisa las claves y los registros correspondientes antes de volver atrás.

## Índices y versiones nuevas

El servidor crea los índices que falten cada vez que arranca y escribe `Indexes are current` en la consola. Si aparece `Indexes missing in`, revisa esa colección (normalmente hay duplicados) y ejecuta `bun run db:indexes` desde `web/` con las variables de producción. Sin los índices de caducidad, las sesiones y los límites vencidos no se borran nunca y la base crece sin parar.

Las llaves de acceso quedan ligadas a `id.karmancos.space`. Los datos que guardan las aplicaciones se cifran con `KARMANCOS_DATA_ENCRYPTION_KEY_B64` o, si falta, con una clave derivada de `KARMANCOS_SUBJECT_HMAC_SECRET`. Conserva la que uses junto con las copias de seguridad.
