# gc-sync · Substack → gilcarrasquero.com

Mantiene la sección de ensayos de **gilcarrasquero.com** al día con el Substack de Gil, sin intervención.

## Qué hace

Cada dos horas, en GitHub:

1. Mira los últimos ensayos publicados en Substack.
2. Compara con los índices de la web (`/en/essays/` y `/es/ensayos/`).
3. Si hay uno nuevo, lo separa en sus dos versiones (inglés · español), genera las dos páginas con el mismo diseño del resto y añade el ensayo arriba de los dos índices y en las tarjetas de la portada.
   - **Imágenes ligeras.** Cada imagen se descarga de Substack y se convierte: WebP a tamaño completo para el ensayo (`/images/ensayos/…webp`), miniatura WebP de 900 px para los índices y la portada (`/images/ensayos/thumb/…webp`) y JPG de 1200 px para compartir en WhatsApp, LinkedIn, etc. (`/images/og/…jpg`). El PNG original no se sube.
   - **Sitemap.** `sitemap.xml` se actualiza con todos los ensayos de los dos índices; las páginas que no son ensayos se conservan tal cual.
4. Publica en Netlify **solo esos archivos**, conservando todo lo demás de la web tal cual. El deploy anterior queda en Netlify para volver atrás con un clic. Antes de publicar comprueba que la lista de archivos actuales que da Netlify está completa (todos los ensayos enlazados en la web deben estar en ella); si no lo está, se detiene sin publicar nada y avisa.
5. Avisa por correo (vía GitHub):
   - **Publicado en la web: …** cuando todo salió bien.
   - **Revisar: no pude publicar «…»** si un ensayo no tiene la estructura esperada. En ese caso no publica nada de ese ensayo, ni a medias.
   - **La sincronización falló** si algo externo falla (Substack o Netlify caídos, clave caducada…). Ese aviso se abre una sola vez y se cierra solo cuando vuelve a funcionar.

Cada publicación queda anotada en `log/registro.md`.

## Qué espera de un ensayo en Substack

La estructura habitual:

- Título y subtítulo en la forma «English | Español».
- Primero la versión inglesa, con la nota «Para español, scroll hacia abajo.».
- Un separador (la línea horizontal).
- Después la versión española, empezando por su título y su subtítulo.

Si solo hay un idioma, se publica en ese idioma. Solo se publican los ensayos públicos, no los de pago.

## Instalación (una sola vez)

1. **Repositorio.** Un repositorio **privado** de GitHub, por ejemplo `gc-sync`, con estos archivos.
2. **Clave de Netlify.** En Netlify: *User settings → Applications → Personal access tokens → New access token*. Ponle de nombre `gc-sync` y caducidad *No expiration* (o la más larga posible). Copia la clave.
3. **Guardarla en GitHub.** En el repositorio: *Settings → Secrets and variables → Actions*.
   - Pestaña *Secrets → New repository secret*: nombre `NETLIFY_AUTH_TOKEN`, valor la clave del paso 2.
   - Pestaña *Variables → New repository variable*: nombre `NETLIFY_SITE_ID`, valor el *Site ID* que aparece en Netlify en *Site configuration → General*. Este paso es opcional: sin él, el proceso busca el sitio por el dominio.
4. **Primera prueba.** *Actions → Substack → web → Run workflow*, con modo `dry-run`. Debe terminar en verde con «La web ya estaba al día».
5. Listo. A partir de ahí corre solo.

## Uso

- **Normalmente: nada.** Publica en Substack como siempre. En un máximo de unas dos horas el ensayo está en la web y te llega el aviso.
- **Corregiste una errata en Substack después de publicar:** *Actions → Substack → web → Run workflow*, con modo `production` y en *refresh* el slug del post (por ejemplo `as-thyself-como-a-ti-mismo`). Regenera las dos páginas en la misma dirección.
- **Ver antes de publicar:** *Run workflow* con modo `draft`. Deja un borrador en Netlify con su enlace de vista previa, sin tocar la web.
- **Pausar:** *Actions → Substack → web → ⋯ → Disable workflow*. Para reanudar, *Enable workflow*.
- **Deshacer una publicación:** en Netlify, *Deploys* → elegir el anterior → *Publish deploy*.

## Depósito directo (la vía segura)

Substack rechaza las peticiones que llegan desde servidores, incluidos los de GitHub. La lectura automática depende entonces de un relé externo, que puede tardar horas en ver un ensayo nuevo y que solo conoce la descripción social del post, no su subtítulo. El depósito directo no depende de nadie: el ensayo entra en la web desde el mismo paquete con el que se publica en Substack (los dos `.md`), y una huella demuestra que dice lo mismo que lo publicado.

Lo hace Claude dentro del protocolo de publicación del domingo, en tres pasos:

1. **Crear el depósito** con los dos `.md` del paquete, el slug del post, su fecha y hora de publicación y la dirección de la imagen de cabecera en Substack:

   ```
   node scripts/deposit.js make --en "EN - ….md" --es "ES - ….md" --slug a-god-a-soul-and-a-machine \
     --date 2026-12-20T07:00:00Z --alt "…" \
     --cover https://substack-post-media.s3.amazonaws.com/public/images/….png
   ```

   Queda en `inbox/<slug>.json`, con su huella.

2. **Comprobar que dice lo mismo que lo publicado.** `node scripts/deposit.js snippet <slug>` da un código que se ejecuta en el navegador de Gil, en cualquier página de gilcarrasquero.substack.com; lee el post publicado y devuelve su huella. `node scripts/deposit.js check <slug> '<lo que devolvió>'` compara las dos: palabras, cursivas, negritas, enlaces, separador, imagen, título, subtítulo, dirección y fecha. Si algo no coincide, dice en qué bloque. Una corrección hecha a mano en Substack se repite en el `.md` y se vuelve a crear el depósito.

3. **Publicar.** Con el depósito en la rama `main`, la siguiente pasada lo publica. Para no esperar: *Run workflow* en modo `production`, o `draft` para ver antes un borrador.

Qué conviene saber:

- Un depósito manda sobre lo que Substack o el relé digan del mismo post, y basta por sí solo cuando Substack no se deja leer.
- Si el ensayo ya está en la web, el depósito no cambia nada. Para sustituirlo (una corrección), se rehace el depósito y se ejecuta con su slug en *refresh*.
- Un depósito con fecha futura espera a su hora.
- Un depósito defectuoso (le falta un campo, o su texto cambió después de calcular la huella) no se publica: llega un aviso «Revisar».
- Los depósitos se quedan en `inbox/` como registro de lo publicado.

## Límites conocidos

- Si borras un ensayo en Substack, no se borra solo de la web.
- Las correcciones hechas en Substack después de publicar no se reflejan solas: se usa *refresh*.
- En cada pasada mira los 12 ensayos más recientes; es más que suficiente para publicar uno por semana.
- La lectura automática (sin depósito) llega con el retraso del relé, a veces de muchas horas. Además, si el post tiene una descripción social distinta de su subtítulo, la página inglesa saldría con esa descripción en el lugar del subtítulo. El depósito directo evita las dos cosas.

## Archivos

- `lib/generator.js`: convierte un post de Substack en las páginas de la web. Es el mismo código que se usó para la puesta al día manual de noviembre de 2026.
- `lib/deposit.js` y `scripts/deposit.js`: el depósito directo (crearlo, su huella, la comprobación contra lo publicado).
- `inbox/`: los depósitos, uno por ensayo.
- `scripts/sync.js`: lee los depósitos, Substack y la web, genera y publica en Netlify.
- `scripts/report.js`: resumen, avisos y registro.
- `.github/workflows/sync.yml`: el horario (cada 2 horas) y el botón *Run workflow*.
- `test/`: pruebas (`npm test`).
