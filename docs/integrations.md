# Dar de alta las integraciones

Lo hace el superadmin una sola vez, cuando Nexus ya tiene dominio. En los ejemplos, `https://nexus.example.com` es ese dominio. Render y npm no necesitan nada: cada usuario pone su clave o el nombre de su cuenta.

Nexus comprueba los datos al guardarlos y no vuelve a mostrar los secretos. Si se cambia el identificador o el Client ID, hay que escribir de nuevo los secretos.

## GitHub

En GitHub, *Settings → Developer settings → GitHub Apps → New GitHub App*:

| Campo | Valor |
| --- | --- |
| Homepage URL | `https://nexus.example.com` |
| Callback URL | `https://nexus.example.com/connect/github` |
| Request user authorization (OAuth) during installation | Desmarcado |
| Setup URL | `https://nexus.example.com/connect/github` |
| Redirect on update | Marcado |
| Webhook, Active | Desmarcado por ahora |
| Where can this GitHub App be installed? | Any account |

Con «Only on this account», la App solo se puede instalar en la cuenta que la crea y no en las organizaciones.

| Permiso | Acceso |
| --- | --- |
| Actions, Contents, Deployments, Pull requests, Secrets, Workflows | Lectura y escritura |
| Administration, Checks, Commit statuses, Metadata | Lectura |
| Organization: Members | Lectura |

Members sirve para saber si quien conecta administra la organización. Nexus solo acepta la cuenta propia y las organizaciones que administra; las demás se ignoran, aunque tenga acceso a algún repositorio.

Administration sirve solo para saber si el runner del servidor está conectado antes de desplegar. Sin ese permiso, Nexus despliega igual, pero no puede avisar de que la Raspberry está apagada.

Después, generar un Client secret y una Private key. A Nexus van el App ID, el Client ID, el Client secret, el contenido del archivo `.pem` y un secreto para el webhook, creado con `openssl rand -hex 32`.

## Vercel

En Vercel, *Integrations → Integrations Console → Create*, con una integración de cuenta conectable:

| Campo | Valor |
| --- | --- |
| URL Slug | El nombre que se pone en Nexus como «Nombre en la URL» |
| Redirect URL | `https://nexus.example.com/connect/vercel` |
| Scopes | Project, Deployment e Integration Configuration con lectura y escritura; Team y User con lectura |

A Nexus van el slug, el Client ID y el Client secret. Sin esta integración, cada usuario puede conectar Vercel con un token.
