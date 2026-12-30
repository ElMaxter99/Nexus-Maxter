# Dar de alta las integraciones

Lo hace el superadmin una sola vez, cuando Nexus ya tiene dominio. En los ejemplos, `https://nexus.example.com` es ese dominio. El correo se configura también en *Integraciones*, como explica [Probar el correo](deployment.md#probar-el-correo). Render y npm no necesitan nada: cada usuario pone su clave o el nombre de su cuenta. Para publicar librerías, cada paquete se prepara una vez, como explica [Publicar en npm](#publicar-en-npm).

Nexus comprueba los datos al guardarlos y no vuelve a mostrar los secretos. Si se cambia el identificador o el Client ID, hay que escribir de nuevo los secretos.

## GitHub

El [comando de puesta en marcha](setup.md) puede crear esta App con todo rellenado. Para hacerlo a mano, en GitHub, *Settings → Developer settings → GitHub Apps → New GitHub App*:

| Campo | Valor |
| --- | --- |
| Homepage URL | `https://nexus.example.com` |
| Callback URL | `https://nexus.example.com/connect/github` |
| Request user authorization (OAuth) during installation | Desmarcado |
| Setup URL | `https://nexus.example.com/connect/github` |
| Redirect on update | Marcado |
| Webhook, Active | Desmarcado: Nexus consulta a GitHub y no recibe sus webhooks |
| Where can this GitHub App be installed? | Any account |

Con «Only on this account», la App solo se puede instalar en la cuenta que la crea y no en las organizaciones.

| Permiso | Acceso |
| --- | --- |
| Actions, Contents, Deployments, Pull requests, Secrets, Workflows | Lectura y escritura |
| Administration, Checks, Commit statuses, Metadata | Lectura |
| Organization: Members | Lectura |

Members sirve para saber si quien conecta administra la organización. Nexus solo acepta la cuenta propia y las organizaciones que administra; las demás se ignoran, aunque tenga acceso a algún repositorio.

Administration sirve solo para saber si el runner del servidor está conectado antes de desplegar. Sin ese permiso, Nexus despliega igual, pero no puede avisar de que el servidor está apagado.

Después, generar un Client secret y una Private key. A Nexus van el App ID, el Client ID, el Client secret, el contenido del archivo `.pem` y un secreto para el webhook, creado con `openssl rand -hex 32`: el formulario lo pide, aunque hoy no se usa.

Para gestionar [la configuración y los secretos](configuration.md) de un servidor, la App tiene que ver también el repositorio `nexus-config`.

## Vercel

En Vercel, *Integrations → Integrations Console → Create*, con una integración de cuenta conectable:

| Campo | Valor |
| --- | --- |
| URL Slug | El nombre que se pone en Nexus como «Nombre en la URL» |
| Redirect URL | `https://nexus.example.com/connect/vercel` |
| Scopes | Project, Deployment e Integration Configuration con lectura y escritura; Team y User con lectura |

A Nexus van el slug, el Client ID y el Client secret. Sin esta integración, cada usuario puede conectar Vercel con un token.

## Telegram

Es opcional: sin bot, los avisos llegan solo por correo y nadie ve Telegram en sus ajustes. Cada instalación de Nexus usa su propio bot.

1. En Telegram, abrir [@BotFather](https://t.me/BotFather) y enviar `/newbot`. Pide un nombre y un usuario acabado en `bot`, y responde con el token.
2. En Nexus, como superadmin, *Integraciones → Telegram*: pegar el token, comprobarlo y guardarlo.

Al guardar, Nexus le dice a Telegram que escriba a `https://nexus.example.com/api/telegram/webhook`. Esa dirección tiene que ser pública y con HTTPS, así que no funciona en un `localhost`. Un bot solo admite un webhook: no sirve el de otra aplicación.

Después, cada usuario conecta su cuenta en *Ajustes → Conexiones → Telegram*, y el superadmin, en *Ajustes → Avisos → Telegram*. Cambiar el token por otro del mismo bot no afecta a nadie. Con un bot distinto, cada usuario tiene que volver a conectar y Nexus se lo dice por correo.

El resto se lleva también desde *Integraciones → Telegram*: foto, nombre y descripciones, mensajes, muletillas de los avisos y respuestas a comandos, personas y límites contra el abuso. En @BotFather solo quedan crear o borrar el bot, su `@usuario` y renovar el token.

## Publicar en npm

Nexus lanza `publish.yml` en GitHub Actions y npm reconoce ese workflow como [publicador de confianza](https://docs.npmjs.com/trusted-publishers). No le afecta que npm retire los tokens que publican sin segundo factor, [previsto para el 28 de febrero de 2027](https://github.blog/changelog/2026-12-14-npm-ending-bypass-2fa-direct-publishing-feb-28-2027-whats-next-ga/).

### La primera versión de un paquete nuevo

npm solo admite un publicador en un paquete que ya existe, así que la primera versión necesita una clave. Se guarda una vez por cuenta en *Ajustes → Conexiones → npm → Clave*:

1. En npm, *Access Tokens → Generate New Token*, con el permiso *Read and write (stage only)*, limitado a la organización o al usuario (`@cuenta`) y con la caducidad que se prefiera. Con ese permiso, npm deja las versiones a la espera de que alguien las apruebe con su segundo factor.
2. Pegarla en Nexus, que comprueba que npm la acepta y la guarda cifrada.

Nexus propone los paquetes de los repositorios del usuario cuyo `package.json` tiene el nombre de una cuenta conectada (`@cuenta/libreria`) o de una organización en la que esa cuenta ya publica, no es privado y todavía no está en npm. Al añadir el primero de una organización sin conectar, Nexus la conecta, y ahí se guarda su clave. El repositorio necesita el workflow de la plantilla `npm@3` o posterior: los anteriores hay que actualizarlos desde *Publicar → Actualizar*.

Al publicar esa primera versión, Nexus guarda la clave como secreto `NPM_STAGE_TOKEN` del repositorio y lo borra en cuanto termina el workflow. La versión se aprueba en npm, y después se configura el publicador para las siguientes. Hasta entonces, npm reserva el nombre con una versión `0.0.0-stage`, que Nexus no cuenta como publicada.

### Preparar una librería

Hace falta una vez por librería:

1. Fusionar la PR de workflows que abre Nexus. `repository` en `package.json` tiene que apuntar al repositorio.
2. En npm, *Packages → la librería → Settings → Trusted publishing → GitHub Actions*, con la organización, el repositorio y `publish.yml`, sin entorno. `npm stage publish` está siempre permitido; hay que marcar también `npm publish` si la plantilla publica sin aprobación.
3. Publicar en los dos días siguientes: npm caduca un publicador que no se ha usado.

La cuenta de npm necesita segundo factor. También se puede hacer desde la terminal, con npm 11.15 o posterior:

```bash
npm trust github @cuenta/libreria --repo cuenta/libreria --file publish.yml --allow-stage-publish
```

Si npm rechaza un publicador bien configurado, puede que haya caducado: hay que borrarlo y crearlo de nuevo. También hay [un fallo abierto en npm](https://github.com/npm/cli/issues/9969) con repositorios de GitHub creados o renombrados después del 15 de julio de 2026. No afecta a todos. Mientras tanto, esa versión se puede publicar a mano, con `npm login` y `npm publish --access public` desde la carpeta de la librería.

### Qué pasa al publicar

Al publicar, Nexus crea la etiqueta `v1.0.7` si falta, lanza el workflow con ella y espera hasta 30 días a que la versión aparezca en npm. Con `npm stage publish` hay que aprobarla allí, en *Staged Packages*. npm no avisa de un rechazo, así que en ese caso hay que cancelar la publicación en Nexus.
