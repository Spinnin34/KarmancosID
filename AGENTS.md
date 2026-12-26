# Karmancos ID: guía para agentes de IA

Proveedor OAuth 2.0 / OpenID Connect en producción. **Un push a `main` se despliega solo en cerca de un minuto** (`web/scripts/ptero.sh`): no subas nada sin pasar las comprobaciones.

¿Quieres integrar una aplicación, no cambiar este repositorio? Lee <https://id.karmancos.space/llms-full.txt>.

## Mapa

| Qué | Dónde |
| --- | --- |
| Rutas de la API y su orden | `web/src/server/identity/handler.ts` |
| OAuth/OIDC, tokens, renovación | `web/src/server/identity/oauth.ts`, `security.ts` |
| Sesión y cookies | `web/src/server/identity/session.ts` |
| Cierre de sesión y avisos | `web/src/server/identity/logout.ts` |
| Iconos de aplicaciones | `web/src/server/identity/site-icon.ts` |
| Peticiones a direcciones ajenas | `web/src/server/identity/public-request.ts` (única vía permitida) |
| Servidor de producción (Bun) | `web/scripts/serve.mjs` |
| Páginas y componentes | `web/src/pages`, `web/src/components` |
| SDK | `sdk/index.js`; `web/public/sdk/v1.js` es una copia generada |
| Guía pública para modelos | `web/src/lib/ai-docs.ts` |

## Comandos, desde `web/`

```sh
bun install
bun run dev:local   # base en memoria, app de ejemplo en :4399
bun run check
bun run lint
bun run test
bun run test:e2e
bun run build
```

## Lo que no se puede romper

- El emisor, las claves de firma, `KARMANCOS_SUBJECT_HMAC_SECRET` y `sectorIdentifier`: cambiarlos da un `sub` nuevo a todo el mundo y las aplicaciones pierden a sus usuarios.
- PKCE `S256`, `state` y comparación exacta de `redirect_uri`.
- Una sesión no se cierra por inactividad ni por un fallo temporal. Salir en un dispositivo (`publicId`, el `sid` de los tokens) no cierra los demás; cambiar la contraseña sí cierra todo.
- Reutilizar un refresh token pasados 60 segundos cierra su familia. Dentro de ese margen se renueva otra vez.
- Las exportaciones del SDK son un contrato público: `v1.js` se actualiza solo en sitios que no controlamos. Añade, no cambies.
- Nada de secretos, tokens, códigos ni correos en los registros.

## Costumbres

- Tras editar el SDK: `bun run sdk:sync`, actualiza `sdk/index.d.ts`, `sdk/README.md` y `web/src/lib/ai-docs.ts`. Una prueba compara la guía con el SDK, los permisos y el descubrimiento.
- `serve.mjs` y las rutas de Astro son dos servidores: una ruta dinámica nueva debe funcionar en ambos.
- Textos para personas en español claro; código y comentarios en inglés. Los comentarios explican el porqué.
- Una colección o consulta nueva puede necesitar índice en `web/scripts/create-indexes.mjs`.
- La interfaz usa Balsa UI: lee `web/AGENTS.md` antes de crear controles.
