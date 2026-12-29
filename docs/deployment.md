# Desplegar Nexus en Cloudflare

Nexus se actualiza [desde el propio Nexus](#actualizar-nexus), con la cuenta del superadmin. Por debajo lanza el workflow [Desplegar Nexus](../.github/workflows/deploy.yml), que también se puede lanzar a mano en GitHub. Aplica las migraciones pendientes, publica la API y la web, y comprueba que responden. Las claves de Nexus están solo en Cloudflare; GitHub guarda únicamente el permiso para desplegar.

## La primera vez

[Un solo comando](setup.md) hace los pasos de este apartado y pide solo lo imprescindible. Aquí están para hacerlos a mano.

Hace falta Node 24 y una terminal de macOS, Linux o WSL.

### 1. Cuenta de Cloudflare

Crea la cuenta con el plan gratuito, sin tarjeta. En *Workers & Pages*, elige tu subdominio con *Change*, junto a *Your subdomain*. Nexus quedará en `https://nexus.<subdominio>.workers.dev`.

### 2. Base de datos y claves

Desde la raíz del repositorio, con la dirección real en la última línea:

```bash
npm ci
cd api
npx wrangler login
npx wrangler d1 create nexus --location weur --no-update-config

export CREDENTIALS_KEY="$(openssl rand -base64 32)"
export ACCESS_KEY="$(openssl rand -base64 32)"
echo "CREDENTIALS_KEY: $CREDENTIALS_KEY"
echo "ACCESS_KEY: $ACCESS_KEY"

printf %s "$CREDENTIALS_KEY" | npx wrangler secret put CREDENTIALS_KEY
printf %s "$ACCESS_KEY" | npx wrangler secret put ACCESS_KEY
printf %s "https://nexus.<subdominio>.workers.dev" | npx wrangler secret put APP_ORIGIN
```

Guarda las dos claves en tu gestor de contraseñas: Cloudflare no las vuelve a mostrar. Más abajo se explica [qué hacer si se pierde una](#si-se-pierde-el-acceso-o-una-clave).

No cierres la terminal: el paso 4 usa `ACCESS_KEY`.

### 3. Permiso para desplegar

En Cloudflare, *Manage Account → Account API Tokens → Create Token*, con la plantilla *Edit Cloudflare Workers*. Añade el permiso *D1: Edit*, que la plantilla no trae, y limítalo a tu cuenta. En *Token expiration*, elige *1 year*. Cuando caduque, [se renueva con un comando](setup.md#el-token-caduca).

En GitHub, *Settings → Environments → New environment* del repositorio, crea `production`. En *Deployment branches and tags*, elige *Selected branches and tags* y añade solo `master`. Así ninguna otra rama puede leer el permiso. En ese mismo entorno, en *Environment secrets*, crea dos secretos:

| Secreto | Valor |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | El token anterior |
| `CLOUDFLARE_ACCOUNT_ID` | El Account ID que muestra `npx wrangler whoami` |

Después, *Actions → Desplegar Nexus → Run workflow*. Al terminar, el resumen enlaza la dirección.

### 4. Primeras cuentas

En la terminal del paso 2:

```bash
npm run accounts:create -- --superadmin <nombre> --user <nombre>=<correo> --remote
```

El superadmin puede llevar correo, con `<nombre>=<correo>`, distinto del correo del usuario. Sin él no recibe códigos: si olvida la contraseña, se recupera repitiendo el comando con `--reset`. Los correos van directos a la base de datos y no pasan por el repositorio ni por GitHub. El comando muestra el código del superadmin, que vale 24 horas y un solo uso.

Abre `https://nexus.<subdominio>.workers.dev/code?user=<nombre>`, con el nombre del superadmin, escribe ese código, define la contraseña y configura la app de autenticación. Si lo dejas a medias, repite el comando y entra con el código nuevo.

### 5. GitHub y Vercel

Como superadmin, en *Integraciones*, con los datos de [Dar de alta las integraciones](integrations.md). No hacen falta más secretos en Cloudflare: se guardan cifrados en la base de datos.

## Actualizar Nexus

Como superadmin, en *Nexus*, Nexus avisa cuando hay una versión nueva y la instala con *Actualizar*. Nada se instala sin que alguien lo pida o lo deje [programado](#programar-las-actualizaciones). Una vez instalada, cada dispositivo que tenga Nexus abierto pasa a ella sin preguntar, y espera si hay algo a medias.

Hace falta que la GitHub App vea el repositorio que despliega Nexus: si no lo ve, *Dar acceso en GitHub* abre la página para añadirlo.

El workflow descarga la versión publicada en [ElMaxter99/Nexus-Maxter](https://github.com/ElMaxter99/Nexus-Maxter/releases), también desde una copia. Así no hay conflictos, pero **los cambios propios en el código no se conservan**. Para desplegar tu código, lanza *Desplegar Nexus* en GitHub y deja la versión vacía: usa el último commit de `master`. Si su CI sigue en marcha, espera hasta 30 minutos, y solo despliega si acaba en verde.

Si la versión nueva no responde, el workflow vuelve solo a la anterior. Si Nexus no se abre, lanza el workflow en GitHub con el número de la versión anterior.

### Programar las actualizaciones

En *Nexus → Programar* se elige el día y la hora, una vez o con repetición. En *Nexus → Reglas* se evita desplegar en fin de semana o entre ciertas horas: lo programado pasa al siguiente momento permitido. *Nexus → Historial* cuenta qué pasó con cada versión.

### Crear una versión

Solo en el repositorio oficial, en *Nexus → Crear versión*:

1. *Arreglo*, *Novedad* o *Grande* decide el número. Nexus sube el de `package.json`, pone el tag y escribe las novedades en `CHANGELOG.md`, todo a la vez o nada.
2. Exige la CI de `master` en verde. Si sigue en marcha, puede dejarse pedida, y Nexus crea la versión en cuanto pasa. Si una migración quita algo de la base, solo permite *Grande*, porque después no se puede volver atrás.
3. La versión nace como *pre-release*. Cuando se despliega bien en la instalación oficial, el workflow la marca como definitiva y las demás la ven.

En *Settings → General → Releases*, activa las versiones inmutables para que nadie pueda mover un tag ya publicado.

### Proteger `master`

Solo en el repositorio oficial. En *Settings → Rules → Rulesets*, con una regla para la rama por defecto:

1. En *Bypass list*, añade la GitHub App de Nexus con *Always allow*. Sin ella, *Crear versión* deja de funcionar, porque Nexus escribe el número y el changelog directamente en `master`.
2. En *Target branches*, elige *Include default branch*.
3. Marca *Restrict deletions*, *Block force pushes* y *Require a pull request before merging*, con cero aprobaciones si trabajas solo.
4. Marca *Require status checks to pass* y añade `api`, `Web 1` a `Web 4` y `Safari 1` a `Safari 3`. Si cambia el reparto de la CI, cambia también esta lista.
5. Pon *Enforcement status* en *Active* y guarda.

Después, crea una versión para comprobarlo. Si GitHub la rechaza, Nexus no deja nada a medias: revisa el paso 1.

## Probar el correo

Como superadmin, en *Integraciones → Correo*:

| Opción | Cuándo | Datos |
| --- | --- | --- |
| SMTP de Gmail | No tienes dominio | Servidor `smtp.gmail.com`, puerto 465, TLS. Usuario y remitente, tu correo de Gmail. Contraseña, una [contraseña de aplicación](https://myaccount.google.com/apppasswords), que exige la verificación en dos pasos |
| Resend | Tienes un dominio verificado en Resend | Token de Resend y un remitente de ese dominio |

Sin dominio, Resend solo envía a la dirección de tu propia cuenta de Resend, así que no sirve para el usuario. El puerto 25 no funciona: Cloudflare lo bloquea.

1. Pulsa *Enviar prueba*. Llega al correo del superadmin o, si no tiene, al remitente.
2. Si llega, pulsa *Guardar*.
3. Cierra la sesión y pide un código para el usuario. Al recibirlo y entrar, queda probado también el correo del usuario.

## Comprobar la tarea de cada minuto

Lanza los despliegues programados, sigue los que están en marcha y reintenta los correos de fallo. Se crea al desplegar y no necesita secretos. Usa uno de los cinco crons del plan gratuito.

La primera vez puede tardar unos 15 minutos en empezar. En Cloudflare, *Workers & Pages → nexus → Settings → Triggers → Cron Events* muestra cada ejecución, hasta 30 minutos después de crear Nexus.

## Activar el aviso de caída

El workflow [Vigilar Nexus](../.github/workflows/monitor.yml) comprueba cada 15 minutos que Nexus y su base de datos responden. Si fallan cuatro intentos seguidos, abre un issue asignado al dueño del repositorio, y GitHub le avisa por correo. Lo cierra cuando Nexus vuelve a responder. GitHub puede retrasar las tareas programadas, así que el aviso puede tardar algo más.

Solo funciona si existe la dirección. En *Settings → Secrets and variables → Actions → Variables*, crea `NEXUS_URL` con `https://nexus.<subdominio>.workers.dev`. Para probarlo:

1. Cambia `NEXUS_URL` por una dirección que no exista y pulsa *Actions → Vigilar Nexus → Run workflow*. En unos dos minutos llega el aviso.
2. Pon la dirección buena y vuelve a ejecutarlo. El aviso se cierra.

No comprueba la tarea de cada minuto. Para pausarlo, borra `NEXUS_URL`.

## Comprobar el límite de CPU

El plan gratuito da 10 ms de CPU por petición y por cada ejecución de la tarea. Esperar a la base de datos o al correo no cuenta.

1. Entra con contraseña, abre *Usuarios*, envía un correo de prueba y pide un código. Repítelo unas diez veces, sin pasar de cinco códigos por hora y cuenta.
2. Con GitHub conectado y un proyecto creado, abre *Desplegar* en PRE y espera a que aparezcan las comprobaciones, unas diez veces y sin lanzar nada. Es lo que más CPU gasta.
3. En Cloudflare, *Workers & Pages → nexus → Observability*, mira `$workers.cpuTimeMs` de cada petición y de la tarea de cada minuto, de mayor a menor.
4. En *Metrics → Errors by outcome*, busca *Exceeded CPU limit*.

| Resultado | Qué hacer |
| --- | --- |
| Ninguna petición cortada y casi todas por debajo de 10 ms | Seguir en el plan gratuito |
| Alguna pasa de 10 ms justo después de desplegar o de un rato sin uso, sin cortes | Seguir: Cloudflare tolera excesos esporádicos |
| Aparece *Exceeded CPU limit* o el error 1102 | Pasar al plan de 5 USD al mes, sin cambiar código |

## Volver atrás

- **Código:** en *Nexus*, *Volver* instala la anterior si comparten el número mayor. Si Nexus no se abre, `npx wrangler rollback`, desde `api`, hace lo mismo. Ninguno toca la base de datos.
- **Base de datos:** antes de migrar, el workflow muestra el comando `d1 time-travel restore` con el punto exacto al que volver. Restaurar borra todo lo guardado después. En el plan gratuito, el historial cubre 7 días.

## Copia de la base de datos

El historial de Cloudflare cubre 7 días y desaparece si se borra la base. Para guardar una copia aparte, desde `api`:

```bash
npx wrangler d1 export nexus --remote --output=nexus.sql
```

Lleva correos y credenciales cifradas, así que no debe salir de un sitio privado. Las claves de Nexus no van dentro.

Cloudflare no acepta su propia exportación tal cual, porque pone unas tablas antes que otras de las que dependen. Para restaurarla en una base nueva y vacía:

```bash
npm run restore:prepare -- "$PWD/nexus.sql" "$PWD/restore.sql"
npx wrangler d1 execute nexus --remote --file=restore.sql
```

La copia preparada no lleva sesiones abiertas, códigos de un solo uso ni intentos fallidos, así que todos tendrán que volver a entrar. Lo demás vuelve a como estaba ese día: revisa los despliegues programados, las cuentas desactivadas y las passkeys, porque puede reaparecer algo que habías quitado.

La CI ensaya la exportación y la restauración con una base local de Cloudflare.

## Si Nexus no responde

1. Mira en [Cloudflare Status](https://www.cloudflarestatus.com) si el fallo es suyo. En ese caso, solo queda esperar.
2. Si empezó justo después de desplegar, [vuelve atrás](#volver-atrás).
3. En *Workers & Pages → nexus → Observability*, busca los errores. `Database unavailable` indica que falla la base de datos.
4. Si se ha agotado el cupo diario del plan gratuito, vuelve a las 00:00 UTC.

Los proyectos que despliega Nexus siguen funcionando aunque Nexus esté caído.

## Si se pierde el acceso o una clave

| Qué se pierde | Qué hacer |
| --- | --- |
| El segundo factor de un usuario | Como superadmin, en *Usuarios*, restablecerlo |
| La contraseña del superadmin sin correo | Repetir el comando del paso 4 con `--reset`, como en la fila siguiente |
| El segundo factor del superadmin | Entrar con un código de recuperación. Si tampoco quedan, repetir el comando del paso 4 con `--reset`, que borra su contraseña, su segundo factor, sus passkeys y sus sesiones, y da un código nuevo |
| `CREDENTIALS_KEY` | Guardar otra con `wrangler secret put`. El superadmin entra con un código de recuperación y vuelve a configurar su app, el correo y las integraciones. Quien use la app necesita también un código de recuperación, o que el superadmin le restablezca el segundo factor. Después, cada usuario vuelve a conectar sus cuentas. Los proyectos y el historial se conservan |
| `ACCESS_KEY` | Guardar otra y repetir el comando del paso 4 con la clave nueva y `--reset`. Los demás usuarios entran con un código por correo y restablecen su contraseña |

## Cambiar a un dominio propio

El dominio tiene que estar en Cloudflare. En GitHub, *Settings → Secrets and variables → Actions → Variables*, crea `NEXUS_DOMAIN` con el dominio, como `nexus.example.com`: el workflow lo usa en cada despliegue. Se actualiza `APP_ORIGIN` con `wrangler secret put`. También cambian las direcciones de vuelta de la GitHub App y de la integración de Vercel, así que conviene decidirlo antes de crearlas.

Las passkeys quedan ligadas al dominio: al cambiarlo dejan de funcionar. Entra con contraseña o código, borra las antiguas y crea otras.
