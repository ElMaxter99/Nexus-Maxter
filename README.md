<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/hero-dark.webp">
  <img src="docs/images/readme/hero-light.webp" alt="Nexus en escritorio y en móvil: un proyecto con sus componentes y un despliegue en curso" width="100%">
</picture>

<p align="center">
  <a href="https://github.com/ElMaxter99/Nexus-Maxter/actions/workflows/ci.yml"><img src="https://github.com/ElMaxter99/Nexus-Maxter/actions/workflows/ci.yml/badge.svg?branch=master" alt="Estado de la CI"></a>
</p>

<p align="center">
  <a href="#puesta-en-marcha"><b>Puesta en marcha</b></a> ·
  <a href="#qué-hace">Qué hace</a> ·
  <a href="#cómo-funciona">Cómo funciona</a> ·
  <a href="#desarrollo">Desarrollo</a> ·
  <a href="#documentación">Documentación</a>
</p>

Nexus es un panel personal de CI/CD. Reúne servidores propios, webs, apps móviles y librerías, y dice qué versión hay en cada entorno, qué falta por desplegar y cómo volver atrás. Funciona igual en el móvil y en el ordenador.

> [!NOTE]
> Nexus está en uso y se despliega a sí mismo. Las novedades de cada versión están en el [changelog](CHANGELOG.md). Las capturas usan datos ficticios.

## Qué hace

| | |
| --- | --- |
| 📦 **Proyectos** | Agrupa las piezas de cada proyecto y avisa de lo que va por detrás del repositorio |
| 🚀 **Despliegues** | De PRE a PRO, con comprobaciones previas, aprobación y confirmación escrita |
| 🏷️ **Versiones** | Ensaya cómo encajan las ramas y, si todo va bien, las alinea, crea el tag que despliega y escribe el changelog. Con la CI en marcha, espera a que pase |
| 🔀 **Mezclar en PRE** | Simula la mezcla de una rama con la de PRE sin tocar el repositorio y, si no hay conflictos, la mezcla y sigue el despliegue |
| ↩️ **Vuelta atrás** | Historial por entorno, con las novedades de cada versión y «Volver a esta versión» |
| 🗓️ **Programados y reglas** | Despliega a su hora y solo si se cumplen tus condiciones: CI en verde, probado en PRE, nada de PRO en fin de semana |
| 🔑 **Configuración y secretos** | Las variables de cada entorno en un servidor propio: importar un `.env`, comparar PRE con PRO, publicar versiones y volver a una anterior |
| 🧩 **Plantillas** | Prepara los workflows de un repositorio y los propone en una PR |
| 📚 **Librerías npm** | Compara npm con el repositorio y publica sin guardar ninguna clave de npm |
| ✉️ **Avisos** | Un correo, un mensaje de Telegram o un aviso en la app cuando algo falla o espera aprobación, con enlace al detalle |
| 🔐 **Acceso propio** | Contraseña con segundo factor o passkey, y varios usuarios con sus cuentas separadas |

### De PRE a PRO

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/flow-dark.webp">
  <img src="docs/images/readme/flow-light.webp" alt="Cuatro pantallas de móvil: elegir la versión, aprobar tras desplegar en PRE, escribir PRO para confirmar y volver a la versión anterior" width="100%">
</picture>

### Dónde despliega

| Destino | Cómo llega | Cómo vuelve atrás |
| --- | --- | --- |
| Servidor propio con Docker | GitHub Actions y un runner propio | Despliega la imagen anterior |
| Vercel | Su API | Vuelta instantánea o nueva compilación |
| Render | Su API | Reactiva la versión anterior |
| App móvil con Capacitor | GitHub Actions y una release | Marca como vigente una release anterior |
| Librería npm | GitHub Actions con trusted publishing | Mueve la etiqueta `latest` |

Cada plan tiene [sus límites](docs/architecture.md#despliegue-aprobación-y-rollback).

## Cómo funciona

Nexus da las órdenes y vigila; no compila nada.

```mermaid
flowchart LR
  device["Móvil u ordenador"] <--> nexus

  subgraph nexus["Nexus · Cloudflare"]
    direction TB
    web["Web<br/>Angular"] <--> api["API<br/>Hono"]
    api <--> database[("Datos<br/>D1")]
  end

  nexus <-->|lanza y consulta| actions["GitHub Actions"]
  nexus <-->|despliega y consulta| providers["Vercel y Render"]
  nexus -->|avisa| mail["Correo o Telegram"]
  actions --> server["Servidor propio"]
  actions --> releases["GitHub Releases"]
  actions --> npm["npm"]
```

- **Pensado para costar 0 € al mes.** Está hecho para caber en el plan gratuito de Cloudflare.
- **Sin ataduras.** La misma API funciona en Node con SQLite, así que puede mudarse a una Raspberry Pi. La CI ensaya la mudanza de los datos en cada cambio.
- **Secretos a salvo.** El navegador cifra los secretos de cada proyecto antes de enviarlos, y el servidor de Nexus nunca los recibe sin cifrar. Para verlos hace falta [tu passkey](docs/configuration.md#ver-y-exportar).

## Puesta en marcha

| Quiero… | Guía |
| --- | --- |
| **Tener mi propio Nexus** | [Poner Nexus en marcha](docs/setup.md) con un comando, solo o con la ayuda de un agente |
| Conectar GitHub, Vercel, Telegram y npm | [Dar de alta las integraciones](docs/integrations.md) |
| Gestionar las variables y los secretos de un servidor | [Configuración y secretos](docs/configuration.md) |
| Probarlo en mi ordenador | Los pasos de abajo |

```bash
git clone https://github.com/<tu-usuario>/Nexus-Maxter.git
cd Nexus-Maxter
npm run setup
```

Parte de [tu copia del repositorio](https://github.com/ElMaxter99/Nexus-Maxter/fork). El comando prepara Cloudflare y GitHub, despliega Nexus y crea tu cuenta. Antes, mira [qué necesitas](docs/setup.md#antes-de-empezar). Después, Nexus [se actualiza desde el propio Nexus](docs/deployment.md#actualizar-nexus).

### En local

Hace falta Node 24 y una terminal de macOS, Linux o WSL.

1. Instala, compila la web y crea las claves:

   ```bash
   git clone https://github.com/ElMaxter99/Nexus-Maxter.git
   cd Nexus-Maxter
   npm ci
   npm run build -w web
   cat > api/.dev.vars <<EOF
   CREDENTIALS_KEY=$(openssl rand -base64 32)
   ACCESS_KEY=$(openssl rand -base64 32)
   APP_ORIGIN=http://localhost:8787
   EOF
   ```

2. Arranca Nexus:

   ```bash
   set -a; . api/.dev.vars; set +a
   npm start -w api
   ```

3. En otra terminal, desde la misma carpeta, crea la primera cuenta:

   ```bash
   set -a; . api/.dev.vars; set +a
   npm run accounts:create -w api -- --superadmin ana=ana@example.com --sqlite nexus.sqlite
   ```

4. Abre `http://localhost:8787/code?user=ana` y escribe el código que muestra el comando.

## Desarrollo

| Comando | Qué hace |
| --- | --- |
| `npm start -w web` | Arranca la web en desarrollo. Necesita la API en marcha con `APP_ORIGIN=http://localhost:4200` |
| `npm start -w api` | Arranca la API en Node y sirve la web si está compilada |
| `npm run lint` | Revisa el estilo del código |
| `npm run typecheck` | Comprueba los tipos |
| `npm test` | Prueba la web y la API, esta en Node y en el entorno de Cloudflare |
| `npm run build` | Compila la web y la API |
| `npm run e2e` | Recorre la web compilada en móvil y escritorio, con la API real en memoria |
| `npm run e2e:safari` | Repite los recorridos con el motor de Safari, salvo las passkeys |
| `npm run rehearse:move` | Ensaya el paso de los datos a SQLite y su restauración en Cloudflare |

La primera vez, los recorridos necesitan `npx playwright install chromium webkit`.

<details>
<summary><b>Variables de la API</b></summary>

<br>

En Cloudflare van en los secretos. En local, en `api/.dev.vars`, que hay que cargar antes de arrancar en Node.

| Variable | Contenido |
| --- | --- |
| `CREDENTIALS_KEY` | Cifra las credenciales guardadas. `openssl rand -base64 32` |
| `ACCESS_KEY` | Protege contraseñas, códigos y sesiones. Cambiarla las invalida todas. `openssl rand -base64 32` |
| `APP_ORIGIN` | Dirección de la web, por ejemplo `https://nexus.example.com` |
| `DATABASE_PATH` | Solo en Node. Ruta de los datos; por defecto, `api/nexus.sqlite` |
| `PORT` | Solo en Node. Por defecto, `8787` |
| `BEHIND_PROXY` | Solo en Node. `true` si hay un proxy delante |

</details>

<details>
<summary><b>Crear y recuperar cuentas</b></summary>

<br>

```bash
ACCESS_KEY=… npm run accounts:create -w api -- --superadmin nombre --user nombre=correo --remote
```

Muestra un código de un solo uso para el superadmin, válido 24 horas. Repetirlo da un código nuevo sin tocar las cuentas.

| Opción | Efecto |
| --- | --- |
| `--remote` | Usa la base de Cloudflare. Sin ella, la base local de Cloudflare |
| `--sqlite ruta` | Usa un archivo SQLite |
| `--reset` | Borra la contraseña, el segundo factor, las passkeys y las sesiones del superadmin |

</details>

### Por dentro

| Carpeta | Contenido |
| --- | --- |
| [`web/`](web) | La web, en Angular |
| [`web/e2e/`](web/e2e) | Los recorridos, con Playwright y axe |
| [`api/`](api) | La API, en TypeScript con Hono y Drizzle |
| [`api/migrations/`](api/migrations) | Los cambios de la base de datos |
| [`api/src/templates/catalog/`](api/src/templates/catalog) | Las plantillas de workflows |
| [`docs/`](docs) | Las guías |

## Documentación

- [Arquitectura, costes y paso a la Raspberry Pi](docs/architecture.md)
- [Poner Nexus en marcha por primera vez](docs/setup.md)
- [Desplegar en Cloudflare, copias y recuperación](docs/deployment.md)
- [Dar de alta GitHub, Vercel, Telegram y npm](docs/integrations.md)
- [Configuración y secretos de cada entorno](docs/configuration.md)
- [Novedades de cada versión](CHANGELOG.md)
