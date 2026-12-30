# Arquitectura de Nexus

Nexus es una web en Angular con una API pequeña, alojada en Cloudflare con una base de datos SQLite (D1). Tiene usuarios propios, y cada usuario conecta sus cuentas de GitHub, Vercel, Render y npm. Un proyecto agrupa componentes, y cada componente dice si lo desplegado es lo último del repositorio. Alojarlo cuesta 0 € al mes, y puede pasar a una Raspberry Pi sin reescribirlo.

## Decisiones

| N.º | Decisión | Elegido o recomendado | Alternativa |
| --- | --- | --- | --- |
| 1 | Dónde se aloja | Elegido: Cloudflare Workers, con D1 como base de datos | Raspberry Pi, como plan B |
| 2 | Acceso a GitHub | GitHub App propia, instalada en la cuenta personal y en sus organizaciones | Token personal: caduca y da más permisos de los necesarios |
| 3 | Aprobación de PRO | En Nexus, que lanza PRO como una ejecución aparte | Revisores de GitHub: no disponibles en repos privados sin Enterprise |
| 4 | Workflows existentes | Adaptarlos sin reescribirlos y ofrecer la plantilla después | Sustituirlos por la plantilla desde el primer día |
| 5 | Workflows generados | Archivos completos dentro de cada repo | Workflows compartidos desde un repo central |
| 6 | Docker en la Pi | Un runner por repo privado; los repos públicos despliegan desde un repo privado aparte | Runner propio también en repos públicos, que GitHub desaconseja |
| 7 | Publicación en npm | Trusted publishing, sin token guardado | Token de npm como secreto del repo |
| 8 | Correo | Resend o SMTP, a elegir en la configuración | Fijar uno solo en el código |

## Cómo encajan las piezas

```mermaid
flowchart TB
  device["Móvil u ordenador<br/>Sesión propia de Nexus"] <--> nexus

  subgraph nexus["Nexus en Cloudflare"]
    direction LR
    web["Web<br/>Angular"] <--> api["API<br/>Reglas, horarios y aprobaciones"]
    api <--> database[("D1<br/>Estado, historial y conexiones")]
  end

  nexus -->|avisa| alerts["Correo, Telegram y app"]
  nexus <-->|lanza workflows y consulta su estado| actions["GitHub Actions en cada repo<br/>Compila, prueba y despliega"]
  nexus <-->|despliega y consulta| providers["Vercel y Render"]
  nexus <-->|publica versiones firmadas| configuration["nexus-config<br/>Configuración y secretos cifrados"]
  actions --> server["Servidor propio<br/>Docker, PRE y PRO"]
  actions --> releases["GitHub Releases<br/>APK, AAB e IPA"]
  actions --> npm["npm<br/>Librerías"]
```

Nexus no entra en la Pi ni publica en npm por su cuenta: esos despliegues pasan por un workflow del repo.

Vercel y Render son la excepción: Nexus llama a su API con la credencial de tu conexión.

## Usuarios, conexiones y proyectos

| Pieza | Qué es | Ejemplo |
| --- | --- | --- |
| Usuario | Quien entra en Nexus. Tiene su propia cuenta, con contraseña y segundo factor | Maxter |
| Conexión | Una cuenta externa de ese usuario | GitHub (cuenta personal y organización), Vercel, Render, npm |
| Proyecto | Un grupo de componentes con un nombre | Tienda |
| Componente | Un repositorio con su destino y sus entornos | La API de la tienda en un servidor propio, con PRE y PRO |

Cada fila de la base de datos lleva su usuario desde el primer día. Un segundo usuario tendría sus propias conexiones y no vería tus proyectos. Compartir un proyecto entre usuarios queda fuera de esta versión.

### ¿Está desplegado lo último?

Nexus guarda el commit desplegado en cada entorno. PRE se compara con el último commit de su rama. PRO se compara con lo que hay en PRE y, si el componente no tiene PRE, con su rama. Si el componente crea versiones desde Nexus, PRO se compara con la rama de la que salen.

Al unir una PR con squash, los commits de la rama no pasan a la principal, aunque su contenido sí. Por eso, si las ramas se han separado, Nexus mira también los archivos: cuando PRO ya tiene todo lo que cambió, no queda nada por desplegar.

Si lanzas a mano un workflow desde GitHub, GitHub no dice qué versión elegiste. En ese caso Nexus muestra «Sin datos» hasta el siguiente despliegue por tag, por rama o desde Nexus.

| Destino | Qué se compara | Aviso |
| --- | --- | --- |
| Servidor propio, Vercel y Render | Commit desplegado y commit más nuevo | «4 por desplegar» |
| npm | Versión en npm y versión del repositorio, más los cambios posteriores | «Por publicar» |

### Qué permite cada conexión

| Conexión | Qué hace Nexus | Límite |
| --- | --- | --- |
| GitHub | Lanzar workflows, leer su estado y abrir PR | Solo los repos donde instales la App |
| Vercel | Ver qué hay en PRO, pasar una versión a PRO y volver atrás | Con el plan gratuito se vuelve al instante solo a la versión anterior; las demás se compilan de nuevo |
| Render | Ver qué hay en PRO, desplegar un commit y volver atrás | En Hobby conserva 5 versiones; en servicios gratuitos caducan a los 7 días |
| npm | Leer versiones públicas, sin credencial, y publicar con un workflow del repo | Solo la primera versión de un paquete nuevo necesita [una clave](integrations.md#la-primera-versión-de-un-paquete-nuevo) |

Render solo envía avisos automáticos en su plan Pro, así que Nexus consulta su API: cada pocos segundos durante un despliegue y, el resto del tiempo, dos componentes por minuto, sin repetir ninguno antes de cinco minutos. En Vercel, volver atrás pausa el despliegue automático. En Render no se pausa al hacerlo por su API, así que Nexus lo apaga justo antes; si no puede apagarlo, no vuelve atrás, y si la vuelta falla, lo deja como estaba. En ambos casos, Nexus muestra la pausa con un botón para reanudarlo. Consultar la API de Render no despierta un servicio gratuito dormido; abrir su URL sí.

### Cómo se identifica cada versión

Cada versión tiene número, fecha, commit y la lista de funciones y arreglos que añadió, sacada de los títulos de sus PR. Si no hay PR, se usan los mensajes de los commits. El número es el tag del repositorio; si el componente no tiene tags, Nexus numera sus despliegues en orden. Antes de desplegar se ve qué se añade, y antes de volver atrás, qué se quita.

En Vercel, cada despliegue conserva su propia dirección, así que una versión antigua se puede abrir sin volver a ella. Por defecto dura 30 días, y las tres últimas de producción se conservan siempre. Después caduca y hay que compilarla de nuevo.

## Stack

| Pieza | Elección | Motivo |
| --- | --- | --- |
| Web | Angular 22, instalable en el móvil | Una sola web para escritorio y móvil |
| API | TypeScript con Hono | Funciona igual en Cloudflare y en Node, así que cambiar de alojamiento no obliga a reescribirla |
| Datos | SQLite (D1) con Drizzle | Poco volumen y sin servidor que mantener |
| Estado en pantalla | La web pregunta a la API cada pocos segundos mientras hay algo en marcha | Sin webhooks ni conexiones abiertas que mantener |
| Pruebas | Vitest, Playwright y axe | Lógica, recorridos en móvil y accesibilidad |

## Dónde se aloja

Cloudflare gana por dos razones. Si la Pi cae, Nexus sigue en pie y puede avisarte. Además, la clave de Nexus puede escribir en todos tus repos, y en la Pi conviviría con un runner que ejecuta código de esos repos.

El plan gratuito da 100.000 peticiones al día, pero solo 10 ms de CPU por petición. Si se queda corto, el plan de pago cuesta 5 USD al mes. La Raspberry queda como plan B.

## Crecer gastando poco

| Paso | Cuándo | Qué se hace | Coste |
| --- | --- | --- | --- |
| 1 | Ahora | Cloudflare gratuito | 0 € al mes |
| 2 | Alguna operación necesita más de 10 ms de CPU o se agota un cupo diario | Plan de pago de Cloudflare, sin cambiar código | Desde 5 USD al mes |
| 3 | Quieres salir de Cloudflare | Raspberry Pi 3 de 1 GB | Luz y mantenimiento |

Los cupos gratuitos que importan son 100.000 peticiones al día, 5 millones de filas leídas y 100.000 escritas al día, y 500 MB por base de datos. Con dos componentes por minuto salen unas 2.900 comprobaciones al día, y 30 componentes se repasan enteros cada cuarto de hora. El registro completo de cada ejecución se queda en GitHub, así que la base crece despacio.

### Pasar a la Raspberry

1. Poner Nexus en pausa y exportar la base: `npx wrangler d1 export nexus --remote --output=nexus.sql`.
2. Crear un archivo SQLite en la Raspberry con esa exportación y comparar el número de filas de cada tabla.
3. Arrancar la misma API en Node, dentro de un contenedor.
4. Volver a poner las claves, que nunca viajan en la exportación.
5. Apuntar el dominio a la Raspberry mediante un túnel. Si cambia la dirección, hay que actualizar también las de la GitHub App y la de Vercel, y volver a guardar el bot de Telegram.

Para que esto siga siendo posible, el código respeta cuatro reglas:

- La lógica no usa nada propio de Cloudflare: base de datos, correo SMTP, tareas programadas y claves están detrás de una interfaz, con una versión para Cloudflare y otra para Node.
- Solo se usa SQL que entienda SQLite normal, sin tablas virtuales, que D1 no sabe exportar.
- Las pruebas de la API se ejecutan en los dos entornos.
- La exportación y la carga se ensayan en la CI. La documentación de Cloudflare no garantiza la carga en SQLite normal, así que se comprueba en cada PR con `npm run rehearse:move`. La carga se hace con las referencias entre tablas desactivadas y se revisan al terminar. El mismo ensayo restaura la exportación en otra base D1.

Lo que se pierde al salir es la recuperación de la base a cualquier momento de los últimos 7 días, que habría que sustituir por copias diarias. Además, si la Raspberry cae, Nexus cae con ella.

## Acceso y permisos

- **Entrada:** cuenta propia de Nexus, con usuario o correo y contraseña, o con un código de un solo uso enviado al correo. No hay registro público. Pasadas 12 horas desde la entrada, se pide de nuevo el código para desplegar en PRO, guardar secretos, crear la PR, añadir o borrar componentes, conectar o desconectar cuentas y reanudar el despliegue automático. Una cuenta con contraseña y sin segundo factor pide un código por correo antes de configurarlo.
- **Segundo factor:** app de autenticación o código por correo, con códigos de recuperación. Un superadmin configura siempre la app, para poder entrar aunque falle el correo. Cambiarlo, igual que cambiar la contraseña, cierra las demás sesiones. También se pueden cerrar desde la cuenta, siempre con la contraseña o una passkey.
- **Copia en el dispositivo:** la app abre sin conexión y enseña lo último visto: proyectos, componentes, historial, programados y librerías. Nunca guarda registros, conexiones, datos de la cuenta ni nada del superadmin. Caduca a los 7 días sin conectar y se borra al cerrar sesión, desde Ajustes o, si la sesión se cerró desde otro dispositivo, en cuanto vuelve a conectar.
- **Passkeys:** opcionales, además de la contraseña. El dispositivo comprueba la huella, la cara o el PIN, así que cuentan como los dos factores y entran sin pedir código. Nexus guarda solo la clave pública. También valen para «Confirma que eres tú». Restablecer el segundo factor las borra. Quedan ligadas al dominio de `APP_ORIGIN`.
- **Entrar con el móvil:** el ordenador enseña un QR y lo aprueba un móvil con la sesión abierta y confirmada en las últimas 12 horas. El QR dura 2 minutos, sirve una vez y no basta para entrar: la sesión solo la recoge el navegador que lo pidió. Antes de aprobar se ven el dispositivo, el lugar y si comparte red con el móvil. Si no la comparte, hay que escribir el número que enseña el ordenador, con un solo intento. La sesión nueva pide «Confirma que eres tú» en la primera acción delicada. Si se cierra la sesión del móvil antes de que entre el ordenador, la aprobación se anula.
- **Varias cuentas:** un navegador puede tener hasta diez cuentas abiertas y cambiar de una a otra sin volver a entrar. Cada una conserva su propia sesión, con su caducidad y sus 12 horas para las acciones delicadas. La sesión en uso va en una cookie y las demás en otra, las dos fuera del alcance del código de la página. El navegador recuerda además el nombre, el correo, el tipo y la última página de cada cuenta, hasta que se quita o se sale de ella. Una petición solo actúa con la cuenta en uso. Pasar a la de superadmin borra la copia en el dispositivo, que se rehace al volver.
- **Contraseña:** el navegador hace el cálculo pesado que la protege y el servidor guarda solo un resumen con clave. Así cabe en los 10 ms del plan gratuito, y una copia robada de la base no la revela.
- **Intentos:** cinco fallos seguidos bloquean la entrada 15 minutos desde esa conexión. Las respuestas son iguales exista o no la cuenta, y los códigos se usan una sola vez.
- **Superadmin:** gestiona usuarios, integraciones y correo, y consulta la auditoría. No entra en los proyectos de los demás ni ve sus credenciales, pero la auditoría sí le enseña el nombre de cada componente y el contenido de los avisos.
- **Gestión de usuarios:** el superadmin puede suspender cuentas, cerrar sus sesiones, quitarles el segundo factor y exigir otra contraseña en el próximo acceso. Para cambiarla, Nexus envía un código por correo, que vale 24 horas y no anula la contraseña actual hasta que se elige otra, o genera una en el navegador del superadmin, que se muestra una sola vez y, si hay que cambiarla, caduca en 24 horas. Suspender cierra las sesiones y pausa los despliegues programados; la cuenta suspendida solo se le dice a quien acierta sus credenciales. Nadie se gestiona a sí mismo.
- **Primeras cuentas:** un script crea un usuario y un superadmin con los nombres y correos que recibe como parámetros; el del superadmin es opcional. El superadmin entra con un código de un solo uso, define su contraseña y configura el correo. Después, el usuario entra pidiendo un código a su correo.
- **Permisos de la App:** escritura en Actions, contenido, workflows, pull requests, secretos y despliegues; lectura del resto, incluidos los miembros de la organización.
- **Cuentas de GitHub:** Nexus solo acepta la cuenta propia y las organizaciones que administra quien conecta. Así nadie despliega en repos ajenos por tener acceso de lectura.
- **Tokens:** se piden para cada operación y caducan en una hora.
- **Confirmación de PRO:** la comprueba el servidor, no solo la pantalla.
- **Cerrar la app al desplegar:** el código o la passkey viajan en la misma petición que lanza el despliegue (cabecera `X-Identity`), y «Crear y desplegar» de Nexus es también una sola. En cuanto llega, el servidor la termina aunque se cierre la app. En Cloudflare tiene hasta 30 segundos desde ese momento, porque la mantiene `waitUntil`. Después sigue GitHub, Vercel o Render, y la tarea de cada minuto lo vigila.

## Secretos

- **De los proyectos:** el navegador los cifra con la clave pública del repo y Nexus los envía a GitHub Actions. Nexus guarda el nombre y la fecha, nunca el valor.
- **De Nexus:** la clave de la App y la que cifra las conexiones van en los secretos de Cloudflare. La del correo la pone el superadmin y se guarda cifrada en la base de datos.
- **De las conexiones:** GitHub y Vercel se conectan con «Continuar con…», y Render, con una clave. Un token de Vercel queda como alternativa. Con «Continuar con…» Nexus guarda solo el identificador de la instalación y pide un token de una hora cuando lo necesita. Tokens y claves propios se guardan cifrados en la base de datos y no se vuelven a mostrar. En Vercel, el token puede limitarse a un equipo o proyecto y tener caducidad; en Render, la clave puede limitarse a leer y modificar servicios y a desplegar. El permiso de modificar hace falta para pausar el despliegue automático.
- **De los workflows:** en un repo privado, los secretos por entorno de GitHub requieren GitHub Pro, así que las plantillas usan secretos del repositorio, como los de la firma de la app móvil.
- **El `.env` del servidor** solo lo escribe el propio servidor. Nexus no entra en él.
- **Conectar un servidor:** el servidor llama a Nexus, nunca al revés (`api/src/links/` y `web/src/app/servers/`). El QR lleva el identificador del enlace y, detrás de `#`, una clave que no llega a Nexus. El navegador firma con la passkey qué servidor, qué clave y qué entorno se unen, y autentica con la clave del QR la lista de passkeys que hay que aceptar. Así el servidor distingue a quien tiene delante de alguien que controle Nexus. Con el código corto no hay clave, y la terminal pregunta si la passkey es la misma. El servidor solo envía nombres de variables, y Nexus no puede elegir la orden que reinicia la aplicación. Los enlaces caducan y se borran.
- **Configuración por entorno:** se ve, se cambia, se compara, se publica, se importa y se exporta (`api/src/configuration/` y `web/src/app/configuration/`). La configuración y los secretos de un componente con servidor propio viven en `nexus-config`, un repositorio privado del mismo dueño. La configuración va en claro y cada secreto, cifrado con [age](https://age-encryption.org). El navegador cifra los secretos y la API nunca recibe uno sin cifrar ni una clave que lo abra. Los cambios sin publicar se guardan aparte, en `configuration_drafts`. Publicar crea una versión en un solo commit, firmada con una passkey. No pisa otra más nueva ni firma lo que alguien haya cambiado en GitHub por su cuenta. La lista de variables vive solo ahí: las aplicaciones no declaran nada en su repositorio. Cuando PRO tiene una configuración publicada, Nexus avisa de las variables de PRE que le faltan, también al desplegar, pero no detiene el despliegue.
- **Ver un secreto:** lo descifra el navegador, con la passkey cada vez, y se tapa a los 30 segundos. Cada passkey guarda en Nexus la clave de lectura cifrada con lo que solo ella puede generar (WebAuthn PRF). Los secretos marcados como ocultos no se cifran para esa clave, así que nadie los ve desde Nexus.
- **Código de recuperación:** 30 caracteres que abren todos los secretos si se pierden las passkeys. Se genera en el navegador y Nexus solo conoce su clave pública (`api/src/vault/` y `web/src/app/vault/`). Cambiarlo vuelve a cifrar todos los entornos y los firma de una vez.

## Estado

GitHub manda en ejecuciones y código, y `nexus-config`, en la configuración publicada. Nexus guarda proyectos, entornos, despliegues, aprobaciones, reglas, programaciones, avisos y los cambios de configuración sin publicar. Cada despliegue registra versión, commit, entorno, ejecución, resultado y a qué versión sustituyó.

Nexus no recibe webhooks de GitHub: pregunta. Un despliegue en marcha se consulta mientras alguien lo mira y, si no, en la tarea de cada minuto. El resto de los componentes se repasan por turnos, como mucho cada cinco minutos.

## Despliegue, aprobación y rollback

1. Nexus revisa las condiciones: CI en verde, versión existente, servidor conectado y ningún despliegue en curso. Para PRO, además, que ese mismo commit haya funcionado en PRE. Si el repositorio no tiene CI, no bloquea.
2. Lanza el workflow de PRE y sigue la ejecución por su identificador.
3. Con PRE correcto, espera tu aprobación en Nexus.
4. Lanza PRO tras la confirmación escrita.

Cada paso queda en la tabla `operations`, y la base de datos impide dos despliegues a la vez en el mismo entorno. Aprobar o confirmar vuelve a pasar las comprobaciones. Mientras alguien mira la pantalla, Nexus pregunta al proveedor como mucho cada dos segundos.

«Volver a esta versión» cambia según el destino:

| Destino | Cómo vuelve | Límite |
| --- | --- | --- |
| Docker | Despliega la imagen de esa versión | La API conserva 5 versiones; las anteriores se compilan de nuevo |
| Vercel | Vuelta instantánea | Con el plan gratuito, solo a la inmediatamente anterior; el resto se compila de nuevo |
| Render | Reactiva la versión anterior | En Hobby, hasta 5 versiones; en servicios gratuitos, 7 días |
| Móvil | Marca como vigente una release anterior | No desinstala lo que ya está en los teléfonos |
| npm | Mueve la etiqueta `latest` | La versión publicada no se retira |

Ningún rollback deshace cambios en la base de datos.

El historial de un proyecto junta las versiones creadas en Nexus, sus despliegues, los que llegan al proveedor sin pasar por Nexus y lo programado, y cuenta quién llevó cada versión a cada entorno (`api/src/domain/version-journey.ts`). Una misma versión puede conocerse por su tag o por su commit. Buscar por una función compara versiones en GitHub, unas pocas en cada petición; lo leído se guarda.

## Crear versiones

Sirve para componentes de servidor y de móvil cuyo workflow de PRO se lanza al crear un tag. Cada componente dice de qué rama sale la versión, en cuál se publica y cuáles se alinean después.

1. **Ensayo.** Nexus lee el número de `package.json` o deja elegir el siguiente. Comprueba que el tag está libre, la CI y que el workflow se lanza con él, y prueba cada fusión en una rama temporal `nexus/…` que borra al terminar. Las ramas del proyecto no se tocan. También lee en GitHub lo que ha cambiado desde la última versión, con el título de cada PR.
2. **Creación.** Si nada ha cambiado desde el ensayo, mueve todas las ramas y crea el tag en una sola petición: GitHub lo acepta todo o no cambia nada. La rama de PRE lleva `[skip ci]`, salvo que se pida desplegar también en PRE. En ese caso Nexus sigue los dos despliegues a la vez, cada uno con su ejecución.
3. **Seguimiento.** El workflow que lanza el tag se sigue como cualquier otro despliegue. Si falla, se repite sin crear la versión de nuevo.

El commit del número añade además la versión a `CHANGELOG.md`, con la fecha y los cambios (`api/src/domain/changelog.ts`). Sigue el formato que ya tenga el archivo, completa la entrada si alguien la había empezado y crea el archivo si no existe. Se puede quitar en los ajustes de cada componente. Si GitHub no deja leer los cambios, la versión no se crea hasta reintentar. Nexus hace lo mismo con sus propias versiones.

Con la CI en marcha se puede dejar programada: Nexus la mira cada minuto y crea la versión en cuanto pasa (`api/src/versions/awaited.ts`; para el propio Nexus, que además puede desplegarse, `api/src/nexus/awaited.ts`). Si la CI falla o se corta, o si una rama cambia antes, no crea nada, avisa y hay que volver a programarla. Cuenta como un despliegue a mano, así que las reglas de días y horas no la retrasan. A las 24 horas sin terminar la CI, lo deja. Hay como mucho una por componente.

Si las reglas del repositorio no dejan que la GitHub App mueva una rama protegida, GitHub rechaza el cambio completo.

## Mezclar una rama en PRE

Sirve para componentes de servidor y de móvil cuyo PRE tiene una rama.

1. **Simulación.** Nexus compara las dos ramas y las mezcla en memoria como lo haría git, solo leyendo de GitHub: no crea ramas ni commits (`api/src/merges/rehearsal.ts` y `api/src/domain/merge.ts`). Mira también la CI de la rama y si PRE está desplegando, que avisan pero no impiden mezclar. Los conflictos se arreglan fuera de Nexus.
2. **Mezcla.** Si ninguna de las dos ramas ha cambiado desde la simulación, la hace GitHub, que mezcla todo o nada. Si aun así encuentra un conflicto, no cambia nada.
3. **Despliegue.** Si el workflow de PRE se lanza al cambiar su rama, se sigue esa ejecución. Si no, lo lanza Nexus. Con otro despliegue de PRE en marcha, el nuevo va después y no se sigue desde esa pantalla.

La simulación imita a git, pero no es git. Si se le escapa un conflicto, GitHub rechaza la mezcla en el segundo paso. También puede ver uno de más con archivos binarios cambiados en las dos ramas o con textos reescritos casi enteros. No admite repositorios con tantos archivos que GitHub no los liste todos.

## Programados, reglas y avisos

Una sola tarea se ejecuta cada minuto y hace todo el trabajo periódico (`api/src/scheduled-work.ts`). En Cloudflare la lanza un cron y en Node, un temporizador. En cada vuelta sigue un despliegue en marcha, lanza hasta dos programados, reintenta hasta dos avisos y comprueba una conexión y una integración, para no pasar de las 50 peticiones externas por ejecución del plan gratuito.

- **Horas:** se guardan en hora de Madrid, así que un despliegue a las 03:00 sigue a las 03:00 tras el cambio de hora.
- **Condiciones:** cada programado tiene las suyas y se suman las reglas activas de sus proyectos. Se comprueban al llegar la hora, no al programar. Si el repositorio no tiene CI, esa condición no bloquea. Una versión fijada que ya no existe o apunta a otro commit no se despliega.
- **Versiones ya creadas:** si al crear la versión programada no hay nada nuevo, pero alguien dejó una sin desplegar, a su hora se despliega esa. También si la crea a mano entre la hora de crear y la de desplegar: mientras tanto, el programado sigue en la lista y se puede anular. No insiste con la que ya se intentó, se descartó o se retiró. Vale para los proyectos y para Nexus.
- **Reglas que mueven:** «Sin PRO en fin de semana» y «Sin PRO a partir de una hora» no bloquean un programado, sino que lo pasan al siguiente momento permitido (`api/src/schedules/closed-times.ts`). Se suman todas las del proyecto. Si crear el tag ya despliega en PRO, la versión tampoco se crea hasta entonces. Si varias esperan, solo sale la última. No cuentan para lo que se despliega a mano ni para «Desplegar ahora».
- **Reglas de Nexus:** los despliegues programados del propio Nexus tienen las suyas, en `api/src/nexus/rules.ts`: ni en fin de semana ni entre las horas que elija el superadmin. No bloquean, sino que mueven el despliegue al siguiente momento permitido, y no cuentan para «Desplegar ahora». Si varias versiones esperan al mismo día, solo se despliega la última.
- **Conexiones:** cada una se comprueba una vez por hora. Si el proveedor rechaza la credencial, queda anotado desde cuándo; si solo falla el proveedor, no. Vercel dice cuándo caduca su token; GitHub y Render no usan aquí credenciales con fecha y npm no guarda ninguna. Nexus escribe 14 y 3 días antes de que caduque, al caducar y cuando un proveedor deja de dar acceso; cada aviso sale una vez, y uno nuevo solo con otro token u otra pérdida.
- **Esperas:** si la CI sigue en marcha, hay otro despliegue, el servidor está desconectado o no responde un proveedor, Nexus lo intenta cada minuto durante 30 minutos. Después lo marca como bloqueado; si se repite, espera a la siguiente fecha.
- **Retrasos:** si Nexus estaba caído y han pasado más de 30 minutos, no despliega fuera de hora.
- **Sin duplicados:** cada ejecución lleva una clave propia, y un reintento reconoce el despliegue que ya se lanzó.
- **PRO:** programar o editar un despliegue en PRO pide escribir «PRO» e identidad reciente, como desplegar. Reanudarlo pide solo la identidad.
- **Correos:** uno por cada fallo, por cada programado que no se despliega, por cada aprobación pendiente y, si se activa, por cada despliegue correcto. Hay hasta cinco reintentos si el envío falla. El contenido, registro incluido, se borra de la cola al terminar y queda en la auditoría.
- **Telegram:** el superadmin pone un bot para toda la instalación y cada usuario conecta su cuenta con un enlace o un QR de un solo uso, que dura 10 minutos. Elige qué avisos recibe por cada canal, puede apagar Telegram en un proyecto o pausarlo entero. Los mensajes llevan los datos y un botón al detalle, pero nunca el registro. Correo, Telegram y la app se envían y se reintentan por separado. Si el usuario bloquea el bot, Nexus deja de escribirle y se lo dice por correo. Telegram escribe en `/api/telegram/webhook`, la única ruta sin comprobación de origen: exige el secreto que Nexus crea al guardar el bot.
- **App:** cada usuario activa los avisos en los dispositivos que quiera, hasta 10, y elige una vez los temas para todos. Nexus los envía con Web Push, cifrados para cada navegador y firmados con una clave que crea la primera vez y guarda cifrada. Solo escribe a los servicios de Apple, Google, Mozilla y Microsoft. En el iPhone hace falta tener Nexus instalado, y al tocar el aviso se abre su pantalla. Un dispositivo deja de recibirlos al cerrar su sesión, al caducar esta (vuelven al entrar de nuevo, sin los de mientras tanto), al quitarlo en Ajustes o cuando su navegador anula la suscripción. Si alguno recibe el aviso, no se repite en los demás.
- **Avisos del superadmin:** recibe por los mismos canales los suyos, y los elige por temas: Nexus no se despliega, espera su aprobación o tiene una versión instalada; una integración pierde el acceso; alguien entra en su cuenta; o se bloquean las entradas de un usuario, una vez por hora como mucho. Cada integración se comprueba una vez por hora, y el aviso de una avería nunca sale por el canal averiado. Un despliegue de Nexus lanzado a mano se sigue durante dos horas para avisar de cómo acaba. Conecta su Telegram en Ajustes, dentro de Avisos. Los enlaces de estos avisos empiezan por `/superadmin`, para que, si en el dispositivo está abierta otra cuenta, Nexus proponga cambiar a la suya.
- **Administrar el bot:** el superadmin cambia desde Nexus su perfil, lo que dice, sus comandos y sus límites. El perfil vive en Telegram y Nexus solo envía lo que cambia, porque Telegram limita cada cuánto se puede tocar. De quien escribe al bot se guardan el nombre, el usuario y cuántos mensajes manda, nunca el texto, y se borra a los 90 días sin escribir si no tiene cuenta ni está bloqueado. Quien pasa del límite por minuto recibe avisos, después silencios y al final un bloqueo. Telegram no permite que un bot bloquee a nadie: Nexus deja de responderle. El silencio no corta los avisos de despliegue; el bloqueo sí, y desconecta su cuenta. Los avisos de despliegue correcto, de fallo y de aprobación pueden acabar con una muletilla, elegida al azar entre las que guarde el superadmin. Nexus propone unas cuantas y, si el bot no tiene foto, su soldadito, pero no usa nada hasta que se guarda.

## Auditoría

Dos tablas que solo lee el superadmin (`api/src/audit/`):

- **Correos (`sent_mails`):** una fila por correo, con sus intentos y el motivo de cada fallo. Un aviso que se reintenta conserva su fila. De los códigos se guarda que se enviaron, nunca el código. «Enviado» quiere decir que lo aceptó el proveedor, no que llegara. Duran 90 días.
- **Actividad (`activity`):** quién hizo qué, desde qué dispositivo y con qué resultado: entradas y fallos al entrar, cuenta, usuarios, configuración, conexiones, proyectos y despliegues. Un despliegue que acaba mal cambia el resultado de su fila. No se guarda la IP, ni lo que alguien escribió con un usuario que no existe. Dura un año.

La tarea de cada minuto borra lo caducado una vez por hora. Si falla al apuntar algo, la acción sigue adelante. Una acción nueva se registra con `recordAction` desde su ruta. Un aviso fallido se puede volver a enviar; un código, no.

## Actualizar Nexus

El superadmin instala las versiones de Nexus desde Nexus (`api/src/nexus/`). No tiene conexiones propias: usa la GitHub App de la instalación, con un token de una hora limitado al repositorio que la despliega. Su nombre lo pone el propio workflow en `NEXUS_REPOSITORY`, así que no se puede cambiar desde la web.

- **De dónde salen:** de las *releases* del repositorio oficial. Las demás instalaciones solo ven las definitivas.
- **Estado:** Nexus no guarda nada. Lee las ejecuciones de «Desplegar Nexus», cuyo título lleva la versión, y agrupa sus pasos por el principio del nombre. Si cambias esos nombres en `deploy.yml`, cambia también `api/src/nexus/runs.ts`.
- **CI:** «Crear versión» muestra la CI del último commit de `master`, la única que bloquea la versión, y las demás ejecuciones de `ci.yml` en marcha. El tiempo normal es la mediana de las tres últimas en verde. Cortar o repetir una pide Actions, escritura, y solo vale para `ci.yml` (`api/src/nexus/ci.ts`).
- **CI de los proyectos:** «Crear versión» muestra todos los workflows del commit salvo los de despliegue, y las comprobaciones de fuera de GitHub Actions, que no se pueden cortar. Los despliegues de cualquier componente del mismo repositorio, y lo lanzado a mano o por fecha, ni se listan ni se cortan (`api/src/versions/ci.ts`).
- **Barra de estado:** cada proyecto y cada componente dicen si están libres, ocupados o bloqueados. Los despliegues se leen de Nexus, y los lanzados fuera se vuelven a preguntar a su proveedor como mucho cada 20 segundos (`api/src/operations/ongoing.ts`). La CI solo cuenta cuando bloquea una versión con cambios o una publicación pendiente (`api/src/versions/required-ci.ts`), y se pregunta cada 15 segundos en marcha y cada minuto en reposo.
- **Historial:** junta las releases, los despliegues de GitHub y lo programado, y cuenta cómo se creó y se desplegó cada versión (`api/src/domain/nexus-journey.ts`). Los pasos a mano guardan quién los hizo en `nexus_steps`; de los anteriores, el nombre sale de la auditoría, que dura un año.
- **Compatibilidad:** entre versiones con el mismo número mayor, las migraciones solo añaden. Se comprueba al crear la versión, y por eso se puede volver atrás sin tocar la base.

## Plantillas

Cada plantilla es un archivo de `api/src/templates/catalog/` con sus campos, secretos, comprobaciones y workflows. Para añadir una, se crea su archivo, se apunta en `api/src/templates/index.ts` y se le da un ejemplo en `api/test/templates/samples.ts`. El resto de Nexus no cambia.

| Plantilla | Archivos | Cómo despliega |
| --- | --- | --- |
| Servidor con Docker | `ci.yml`, `deploy-pre.yml`, `deploy-prod.yml` y `docker-compose.deploy.yml` | Imagen en GHCR y runner propio. PRO usa la misma imagen que PRE. Si la versión nueva falla, vuelve la anterior |
| Vercel y Render | `ci.yml` | Nexus llama a su API |
| App móvil con Capacitor | `ci.yml`, `deploy-pre.yml` y `deploy-prod.yml` | PRE deja un APK de prueba; PRO crea una release con APK, AAB e IPA sin firmar |
| Librería npm | `ci.yml` y `publish.yml` | Trusted publishing, a la espera de tu aprobación en npm. Solo el job que envía el paquete puede identificarse ante npm, y no ejecuta código del repositorio |

- **PRO solo se lanza desde Nexus.** Los workflows generados no se disparan con un tag, para que la aprobación no se pueda saltar.
- **Lo que ya existe se respeta.** Nexus reconoce los workflows que se pueden lanzar con una rama, un commit o un tag y los usa sin tocarlos. Un archivo hecho o editado a mano solo se sustituye si lo eliges.
- **Versiones.** La primera línea de cada workflow generado lleva la plantilla, su versión y una huella del contenido. Con ellas, Nexus propone una PR cuando hay una versión más nueva y detecta los cambios hechos a mano. Al cambiar lo que genera una plantilla hay que subir su `version`.
- **Aprobación manual.** Es un ajuste de cada componente. Al quitarla, Nexus deja de pedir la aprobación de PRO después de cada PRE, pero nunca lanza PRO por su cuenta.
- **Actualizar.** Nexus guarda los ajustes con los que creó los workflows de cada componente, así que puede proponer la PR de una versión nueva sin volver a preguntarlos. Los ajustes del componente comparan la versión firmada en sus archivos con la de la plantilla.
- **Secretos.** El navegador los cifra con la clave del repositorio antes de enviarlos. Nexus solo ve el valor cifrado y no lo guarda.
- **Repos públicos.** La plantilla de servidor los rechaza, porque GitHub desaconseja los runners propios en ellos.

Los archivos que genera cada plantilla con datos de ejemplo están en `api/test/templates/examples/`. Se actualizan con `npm test -w api -- -u` y la CI los revisa con actionlint.

### Cómo llega al repositorio

| Paso | Qué hace Nexus | Permisos del token |
| --- | --- | --- |
| Revisar | Lee la rama por defecto: qué falta, qué comandos hay y qué workflows se pueden usar | Contents, lectura |
| Previsualizar | Lista los archivos y los secretos, y dice cuáles están guardados | Contents y Secrets, lectura |
| Guardar un secreto | Recibe el valor ya cifrado por el navegador y lo pasa a GitHub | Secrets, escritura |
| Crear la PR | Escribe en una rama `nexus/…` y abre la PR. Repetirlo usa la misma rama y la misma PR | Contents, Pull requests y Workflows, escritura |

Cada token sirve solo para ese repositorio. Nexus nunca escribe en la rama por defecto.

## Límites que conviene conocer

- **Registro en vivo:** cada etapa y paso se ve en marcha, pero GitHub no entrega el texto del registro hasta que termina el trabajo. Mientras tanto hay un enlace a GitHub.
- **Minutos de Actions:** GitHub Free incluye 12 USD al mes para repos privados. Son unos 2.000 minutos de Linux o 190 de macOS, así que compilar iOS conviene solo en releases. Los runners propios no gastan cuota.
- **npm:** publicar sin token es posible con trusted publishing desde máquinas de GitHub. Las configuraciones nuevas dejan la versión en espera de una aprobación tuya en npm, salvo que permitas la publicación directa.
- **Correo:** Resend gratuito permite 100 correos al día y 3.000 al mes.

## Fuentes

- GitHub: [entornos y revisores](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments), [permisos de las Apps](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps), [coste de Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions), [identificador al lanzar un workflow](https://github.blog/changelog/2026-02-19-workflow-dispatch-api-now-returns-run-ids), [seguridad de runners propios](https://docs.github.com/en/actions/reference/security/secure-use), [registros en curso, hilo de la comunidad](https://github.com/orgs/community/discussions/75518)
- Cloudflare: [límites](https://developers.cloudflare.com/workers/platform/limits/), [precios](https://developers.cloudflare.com/workers/platform/pricing/)
- [Vercel: vuelta instantánea](https://vercel.com/docs/instant-rollback), [cuánto se conserva cada despliegue](https://vercel.com/docs/deployment-retention), [integraciones](https://vercel.com/docs/integrations/create-integration)
- [npm: trusted publishing](https://docs.npmjs.com/trusted-publishers)
- Render: [volver atrás](https://render.com/docs/rollbacks), [volver atrás por API](https://api-docs.render.com/reference/rollback-deploy), [despliegues](https://render.com/docs/deploys), [claves](https://render.com/docs/api-keys), [servicios gratuitos](https://render.com/docs/free), [webhooks](https://render.com/docs/webhooks)
- D1: [límites](https://developers.cloudflare.com/d1/platform/limits/), [exportar datos](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
- Vercel: [tokens](https://vercel.com/docs/accounts/access-tokens), [tokens de una hora](https://vercel.com/docs/integrations/create-integration/short-lived-access-tokens)
- [Resend: cuotas](https://resend.com/docs/knowledge-base/account-quotas-and-limits)
