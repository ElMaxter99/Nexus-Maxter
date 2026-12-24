# Nexus

Panel personal para ver, desplegar y revertir todas mis apps desde un solo sitio.

- [Arquitectura, costes y paso a la Raspberry Pi](docs/architecture.md)
- [Desplegar en Cloudflare](docs/deployment.md)
- [Dar de alta GitHub y Vercel](docs/integrations.md)

## Desarrollo

Hace falta Node 24.

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run rehearse:move
npm run build
npm run e2e
```

`npm test` ejecuta las pruebas de la web y las de la API, estas en Node y en el entorno de Cloudflare. `npm run e2e` recorre la web compilada en móvil y escritorio contra la API real en memoria; la primera vez hace falta `npx playwright install chromium`. `npm run rehearse:move` ensaya el paso de la base de datos de Cloudflare a un SQLite normal y su restauración en Cloudflare.

`npm run e2e:safari` repite los recorridos con el motor de Safari, salvo las passkeys, y necesita `npx playwright install webkit`.

`npm start -w web` arranca la web en desarrollo. `npm start -w api` arranca la API en Node y sirve la web si está compilada, con los datos en `nexus.sqlite` o en la ruta de `DATABASE_PATH`. Necesita tres variables, que en Cloudflare van en los secretos y en local, en `api/.dev.vars`:

| Variable | Contenido |
| --- | --- |
| `CREDENTIALS_KEY` | Cifra las credenciales guardadas. `openssl rand -base64 32` |
| `ACCESS_KEY` | Protege contraseñas, códigos y sesiones. `openssl rand -base64 32` |
| `APP_ORIGIN` | Dirección de la web, por ejemplo `https://nexus.example.com` |

Cambiar `ACCESS_KEY` invalida todas las contraseñas y sesiones. En la Raspberry, `BEHIND_PROXY=true` si hay un proxy delante.

## Primeras cuentas

```bash
ACCESS_KEY=… npm run accounts:create -w api -- --superadmin nombre=correo --user nombre=correo --remote
```

Muestra un código de un solo uso para el superadmin, válido 24 horas. Repetirlo da un código nuevo sin tocar las cuentas; con `--reset`, además borra la contraseña, el segundo factor, las passkeys y las sesiones del superadmin. Sin `--remote` usa la base local de Cloudflare, y con `--sqlite ruta`, un archivo.
