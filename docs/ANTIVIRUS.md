# Bloqueos de antivirus

Un antivirus o un filtro DNS puede marcar `id.karmancos.space` como suplantación. El código solo reduce los motivos: la decisión es de cada fabricante y hay que pedirle la revisión.

## Por qué ocurre

- Es una página con campo de contraseña en un subdominio poco conocido. Los filtros automáticos comparan eso con páginas de suplantación.
- Desde esa página se vuelve a otros dominios, como en cualquier inicio de sesión único.
- Hasta ahora no había una página que explicase quién está detrás ni un contacto publicado, y el SDK abría una ventana en blanco que saltaba a otro dominio.

## Qué hace el proyecto

- `/seguridad`, `/privacidad` y `/.well-known/security.txt` identifican el servicio.
- El SDK abre la ventana directamente en su dirección final cuando ya está preparado.
- Los iconos de las aplicaciones se sirven desde Karmancos ID, sin peticiones a terceros al iniciar sesión.

## Qué hacer con un aviso

1. Pide el nombre del antivirus, la dirección exacta, el nombre de la detección y una captura.
2. Comprueba la dirección en [VirusTotal](https://www.virustotal.com/gui/home/url): muestra qué fabricantes la marcan. La consulta es pública.
3. Solicita la revisión a cada fabricante que aparezca:

| Fabricante | Dónde |
| --- | --- |
| Google (Chrome, Firefox, Safari) | [Informar de un aviso incorrecto](https://safebrowsing.google.com/safebrowsing/report_error/), y «Problemas de seguridad» en Search Console |
| Microsoft (Edge, Defender) | [Desde el propio aviso](https://learn.microsoft.com/en-us/troubleshoot/microsoft-edge/development/unexpected-block-warning): «Más información» → el sitio no contiene amenazas |
| Kaspersky | [OpenTIP](https://opentip.kaspersky.com/) |
| Norton | [Safe Web](https://safeweb.norton.com/) |
| Avast y AVG | [Falso positivo](https://www.avast.com/report-false-positive) |
| ESET | [KB141](https://support.eset.com/en/kb141-submit-a-virus-website-or-potential-false-positive-sample-to-the-eset-lab) |

Texto que puedes enviar:

> `https://id.karmancos.space` is the OpenID Connect identity provider for Karmancos services. The password form signs people in to their own Karmancos accounts; it does not imitate any other brand. Details: `https://id.karmancos.space/seguridad`. Source code: `https://github.com/Spinnin34/KarmancosID`. Please review this false positive.

4. Revisa también `karmancos.space` y los demás subdominios: la reputación se comparte, y uno comprometido afecta a todos.

No pidas a nadie que desactive su antivirus.
