# Poner Nexus en marcha

Un comando prepara Cloudflare y GitHub, despliega Nexus y crea tu cuenta:

```bash
git clone https://github.com/<tu-usuario>/Nexus-Maxter.git
cd Nexus-Maxter
npm run setup
```

Antes, [haz tu copia del repositorio](https://github.com/ElMaxter99/Nexus-Maxter/fork) en GitHub y, en su pestaña *Actions*, activa los workflows.

Se puede parar y repetir cuando haga falta: comprueba lo que ya está hecho y sigue por donde se quedó. Si lo prefieres, [un agente de IA](#con-la-ayuda-de-un-agente) te acompaña, o puedes hacerlo [todo a mano](deployment.md#la-primera-vez).

## Antes de empezar

| Qué | Para qué |
| --- | --- |
| Un ordenador con macOS, Linux o Windows con WSL | Desde el móvil no se puede |
| [Node 24](https://nodejs.org) y [Git](https://git-scm.com) | Ejecutar el comando |
| [GitHub CLI](https://cli.github.com) | Configurar el repositorio y lanzar el despliegue |
| Una cuenta de GitHub que administre el repositorio | Guardar los permisos para desplegar |
| Una cuenta de [Cloudflare](https://dash.cloudflare.com/sign-up), gratuita y sin tarjeta | Alojar Nexus |
| Un gestor de contraseñas | Guardar las dos claves de Nexus |
| Una app de autenticación en el móvil | El segundo factor del superadmin |

La copia instala la última versión publicada. En el repositorio oficial, y mientras no haya ninguna, se despliega `master` y su CI tiene que estar en verde.

Decide también la dirección. El comando usa la gratuita, `https://nexus.<subdominio>.workers.dev`. Si quieres un dominio propio, mira antes [qué cambia](deployment.md#cambiar-a-un-dominio-propio): la GitHub App y las passkeys dependen de la dirección.

## Qué hace y qué te pide

| Paso | Qué hace el comando | Qué haces tú |
| --- | --- | --- |
| 1. GitHub | Comprueba que administras el repositorio | Entrar en el navegador, si no lo habías hecho |
| 2. Cloudflare | Abre el navegador y guarda la sesión en tu ordenador | Entrar, pulsar *Authorize*, volver a la terminal y elegir cuenta, si tienes varias |
| 3. Dirección | Propone un nombre y lo reserva en Cloudflare | [Elegir tu parte de la dirección](#qué-dirección-elegir), si la cuenta es nueva |
| 4. Base de datos | La crea en Europa occidental | Nada |
| 5. Claves | Genera `CREDENTIALS_KEY` y `ACCESS_KEY`, las guarda en Cloudflare y deja [una copia en tu ordenador](#la-copia-en-tu-ordenador) | Copiarlas en tu gestor de contraseñas |
| 6. Permiso para desplegar | Crea en GitHub el entorno `production`, solo para `master`, y guarda ahí el token | Crear el token en la página que se abre, con los permisos ya elegidos, ponerle [caducidad de un año](#el-token-caduca) y pegarlo |
| 7. Despliegue | Lanza [Desplegar Nexus](../.github/workflows/deploy.yml) y espera a que termine | Confirmarlo |
| 8. Aviso de caída | Guarda la dirección para que GitHub [vigile Nexus](deployment.md#activar-el-aviso-de-caída) | Nada |
| 9. GitHub App | La prepara con sus permisos y direcciones, y guarda sus claves cifradas en Nexus | Ponerle nombre y pulsar *Create GitHub App* |
| 10. Cuentas | Crea el superadmin y, si quieres, tu usuario de diario, y muestra el código de entrada | Escribir los nombres y el correo del usuario, abrir la dirección, definir la contraseña y configurar la app de autenticación |

### Qué dirección elegir

Nexus queda en `https://nexus.<tu-nombre>.workers.dev`, y tú eliges `<tu-nombre>`. Cloudflare lo llama *subdominio de workers.dev*.

- Lleva letras sin tilde, números y guiones, sin guion al principio ni al final.
- Es único en todo Cloudflare. Si está cogido, el comando te pide otro.
- Vale para toda la cuenta: lo llevarán también otras apps que publiques en ella.
- Cambiarlo después obliga a rehacer la GitHub App y las passkeys.

El comando propone tu usuario de GitHub. Pulsa Intro para aceptarlo.

### Qué pasa con las claves

- Se muestran una sola vez, en una pantalla aparte que se borra al continuar.
- No pasan por el repositorio ni por los registros de GitHub.
- Los correos se escriben en el comando y van directos a la base de datos. El del superadmin es opcional: entra con contraseña y app de autenticación.
- El comando no funciona si lo lanza un agente o un script: solo en una terminal, contigo delante.

### La copia en tu ordenador

El comando guarda una chuleta en `~/nexus-initial-setup/`, fuera del repositorio, y avisa en la terminal cada vez que escribe en ella. Solo la puede leer tu usuario.

- **Lleva** la dirección, el repositorio, la cuenta de Cloudflare, las dos claves, la caducidad del token y los nombres de la GitHub App y de las cuentas, con sus correos.
- **No lleva** el token de Cloudflare, las claves de la GitHub App, contraseñas ni códigos.

Las claves están **sin cifrar**. Pásalas a tu gestor de contraseñas y borra la carpeta al terminar. Si tu carpeta personal se sincroniza con la nube, bórrala también allí.

## El token caduca

GitHub usa un token de Cloudflare para desplegar. Solo puede tocar Workers y D1 de tu cuenta. Al crearlo, elige *1 year* en *Token expiration*: si se filtra, no vale para siempre. El comando avisa si no caduca.

Cuando caduca, **Nexus sigue funcionando**. Lo único que falla es publicar versiones nuevas: [Desplegar Nexus](../.github/workflows/deploy.yml) se para en el primer paso y dice que el token ha caducado. Para renovarlo, en tu ordenador y en la carpeta de Nexus:

```bash
npm run setup:token
```

Abre la página para crear otro, lo comprueba y cambia el de GitHub. No toca la base de datos, las claves ni las cuentas. Después, borra el anterior en *Manage Account → Account API Tokens* y vuelve a lanzar el despliegue.

Usa el mismo comando si pusiste un token sin caducidad o si crees que alguien lo ha visto. En ese caso, borra el anterior cuanto antes.

## Después del comando

1. **Correo.** Entra como superadmin y configura *Integraciones → Correo*, como explica [Probar el correo](deployment.md#probar-el-correo). Sin correo, tu usuario de diario no puede recibir su código.
2. **Vercel, solo si lo usas.** Da de alta [su integración](integrations.md#vercel) o conecta tu cuenta con un token.
3. **Tus cuentas.** Entra con tu usuario de diario y conecta GitHub y el resto en *Ajustes → Conexiones*.
4. **Primera comprobación.** Mira [la tarea de cada minuto](deployment.md#comprobar-la-tarea-de-cada-minuto) y [el límite de CPU](deployment.md#comprobar-el-límite-de-cpu).

Para instalar las siguientes versiones, [actualiza desde Nexus](deployment.md#actualizar-nexus): basta con que la GitHub App vea el repositorio de tu copia.

## Con la ayuda de un agente

Un agente de IA con acceso a esta carpeta puede explicarte cada paso, mirar qué falta y ayudarte con los errores. Ábrelo en la carpeta de Nexus y dile:

> Lee docs/setup-agent.md y ayúdame a poner Nexus en marcha.

El comando lo ejecutas tú en otra terminal. El agente comprueba el avance con `npm run setup:check`, que solo dice qué está hecho. No le pegues claves, tokens ni códigos.

## Si algo falla

`npm run setup:check` muestra qué está hecho y cuál es el siguiente paso.

| Mensaje | Qué hacer |
| --- | --- |
| Falta GitHub CLI | Instálalo desde [cli.github.com](https://cli.github.com) y repite |
| Tu cuenta de GitHub no administra el repositorio | `gh auth switch`, o `gh auth login` con la cuenta correcta |
| El token no sirve para Workers y D1 | Créalo de nuevo con los dos permisos en *Edit* y limitado a la cuenta que elegiste |
| El token de Cloudflare ha caducado o no vale | [`npm run setup:token`](#el-token-caduca) y vuelve a desplegar |
| El entorno `production` admite otras ramas | Deja solo `master` en la página que indica |
| La CI de master no está en verde | Espera a que termine o corrige el fallo |
| El despliegue ha fallado | Abre el enlace que muestra: ahí está el motivo. Si es el token de Cloudflare, usa `npm run setup:token` |
| Hay varias cuentas de Cloudflare | Ejecuta `CLOUDFLARE_ACCOUNT_ID=<id> npm run setup:check` |

Si lo dejas antes de entrar como superadmin, al repetirlo cambia las claves que todavía no protegen nada y te avisa: guarda las nuevas en lugar de las anteriores. Una vez dentro, no las vuelve a tocar.

Para otros problemas, mira [Si Nexus no responde](deployment.md#si-nexus-no-responde) y [Si se pierde el acceso o una clave](deployment.md#si-se-pierde-el-acceso-o-una-clave).
