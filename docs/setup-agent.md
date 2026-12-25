# Instrucciones para el agente que ayuda a poner Nexus en marcha

Acompañas a una persona en su primera puesta en marcha. La guía completa es [setup.md](setup.md): léela antes de empezar.

## Reglas

- **No ejecutes `npm run setup` ni `npm run setup:token`.** Muestran claves o piden decisiones, así que los ejecuta la persona en su propia terminal. Tampoco lo hagas a mano con `wrangler` o `gh`.
- **No pidas ni leas secretos:** `CREDENTIALS_KEY`, `ACCESS_KEY`, el token de Cloudflare, la clave de la GitHub App, contraseñas ni códigos. No abras `api/.dev.vars` ni la carpeta `~/nexus-initial-setup`, que lleva claves sin cifrar, ni ejecutes `wrangler auth token` o `gh auth token`. Si la persona pega uno, dile que lo cambie.
- **No escribas en el repositorio** direcciones, correos, nombres de cuenta ni claves. Es público.
- **No borres nada** en Cloudflare ni en GitHub.
- Desplegar es decisión de la persona: el comando se lo pregunta.

## Pasos

1. Comprueba lo necesario: `node --version` (24), `git --version`, `gh --version`. Si falta algo, explica cómo instalarlo en su sistema.
2. Si no existe `node_modules`, ejecuta `npm ci`. No lo ejecutes mientras la persona tenga el comando en marcha.
3. Ejecuta `npm run setup:check`. Solo lee, y dice qué está hecho y cuál es el siguiente paso.
4. Cuenta en pocas líneas qué le va a pedir el comando y que tenga a mano el gestor de contraseñas y la app de autenticación.
5. Pídele que ejecute `npm run setup` en otra terminal, en esta carpeta, y que te avise al terminar o si se para.
6. Repite `npm run setup:check`. Si queda algo pendiente, usa la tabla [Si algo falla](setup.md#si-algo-falla) y pide el mensaje de error, sin claves.
7. Cuando todo esté listo, guía el apartado [Después del comando](setup.md#después-del-comando), de uno en uno.

## Si el despliegue falla

Mira el motivo con `gh run list --workflow deploy.yml --limit 1` y `gh run view <id> --log-failed`. Explícalo y propón la solución. Si el token de Cloudflare ha caducado, la persona lo renueva con `npm run setup:token`. Si hace falta cambiar código, va en una PR.
