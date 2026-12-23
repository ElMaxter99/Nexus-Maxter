# Nexus

Panel personal para ver, desplegar y revertir todas mis apps desde un solo sitio.

- [Arquitectura, costes y paso a la Raspberry Pi](docs/architecture.md)
- [Diseño de la interfaz](design/README.md)

## Desarrollo

Hace falta Node 24.

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run rehearse:move
```

`npm test` ejecuta las pruebas de la API en Node y en el entorno de Cloudflare. `npm run rehearse:move` ensaya el paso de la base de datos de Cloudflare a un SQLite normal.

`npm start -w api` arranca la API en Node, con los datos en `nexus.sqlite` o en la ruta de `DATABASE_PATH`.
