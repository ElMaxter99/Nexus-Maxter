# Configuración y secretos de cada entorno

Nexus gestiona las variables de los componentes con **servidor propio**: verlas, cambiarlas, compararlas, importarlas, exportarlas y volver a una versión anterior. Vercel, Render y las apps móviles no usan este apartado.

Las variables viven en `nexus-config`, un repositorio privado tuyo en GitHub. La configuración va en claro y cada secreto, cifrado con [age](https://age-encryption.org) en tu navegador. Cómo se protege está en [la arquitectura](architecture.md#secretos).

> [!IMPORTANT]
> Publicar en Nexus no cambia el servidor. Lo publicado queda firmado en `nexus-config`, y es el servidor quien comprueba la firma, lo descifra con su clave y escribe su `.env`. Lo hace la herramienta `nexus-config`, que vive en ese repositorio y no en este.

## Preparar el repositorio

1. Crea un repositorio **privado** llamado `nexus-config` en la misma cuenta u organización que el repositorio del componente.
2. Da acceso a ese repositorio a la GitHub App de Nexus.
3. Añade `registry.yaml` en la raíz:

```yaml
version: 1
projects: {}
```

Al [conectar un servidor](#conectar-el-servidor), Nexus apunta en ese archivo el proyecto, el servicio, el entorno y la clave pública del servidor:

```yaml
projects:
  tienda:
    services:
      api:
        repo: ejemplo/tienda-api
        environments:
          pre: { target: server, recipient: age1… }
```

`repo` es el repositorio del componente en Nexus. Si varios servicios comparten repositorio, Nexus elige el que se llama como el componente.

Cuando Nexus lo encuentra, *Configuración* aparece en la página del componente.

## Crear el código de recuperación

Hace falta antes de guardar el primer secreto. Está en *Ajustes → Seguridad → Passkeys → Código de recuperación*, y Nexus también lo ofrece al importar.

Son 30 caracteres que abren todos los secretos si se pierden las passkeys. Nexus no los guarda, así que apúntalos en más de un sitio. En la misma pantalla se comprueba y se cambia. Al cambiarlo se vuelven a cifrar y a firmar todos los entornos.

Al crearlo, Nexus escribe su clave pública en `registry.yaml`.

## La lista de variables

Vive solo en `nexus-config`: no hay que declarar nada en el repositorio de la aplicación. Añadir, cambiar o quitar una variable se hace en Nexus.

Cuando PRO ya tiene una versión publicada, Nexus marca como *Falta* las variables que tiene PRE y PRO no. Lo recuerda al desplegar en PRO, sin impedirlo. No sabe si el código necesita una variable que no está en ninguno de los dos.

## Importar un `.env`

En *Configuración → Importar*, elige el entorno y el archivo. El navegador lo lee y separa la configuración de los secretos; lo que no es claramente inofensivo se propone como secreto. Revisa el tipo de cada variable antes de guardar, porque la configuración se publica en claro.

Lo importado queda como cambios sin publicar.

## Publicar

Los cambios se acumulan hasta que los publicas en *Revisar*, con una passkey. Cada publicación crea una versión en un solo commit de `nexus-config`.

En *Versiones* está el historial. *Recuperar* prepara sus valores como cambios sin publicar, para revisarlos antes. No se puede volver a una versión cifrada para otras claves, como las anteriores a un cambio del código de recuperación.

## Conectar el servidor

En *Configuración*, mientras el entorno no tenga servidor, sale *Servidor sin conectar*. Hay dos formas de conectarlo:

- **Escanear QR.** En el servidor, en la carpeta de la aplicación, lanza `nexus-config link`. Escanea desde Nexus el QR que dibuja la terminal, o escribe el código que sale debajo.
- **Pegar orden.** Copia la orden de Nexus y pégala en el servidor. También instala la herramienta, así que sirve para la primera vez. Hay una para Linux y otra para Windows.

Nexus enseña qué servidor es. Al aprobarlo con la passkey, el servidor aprende qué passkeys aceptar y Nexus guarda su clave pública en `registry.yaml`. Después compara su `.env` con la última versión y enseña qué variables cambian, solo por su nombre. De las que solo están en el servidor hay que decidir si se conservan o se quitan.

*Aplicar y reiniciar* guarda el `.env` anterior, escribe el nuevo y reinicia la aplicación con la orden que tenga configurada el servidor. Si no arranca, vuelve al anterior. En PRO pide confirmar la identidad.

Las versiones siguientes se aplican igual, con `nexus-config link`. Un entorno con secretos no se puede pasar a otro servidor desde Nexus, porque están cifrados para la clave del primero.

## Ver y exportar

Ver un secreto pide la passkey cada vez, y se tapa a los 30 segundos. *Exportar* descarga un `.env` **sin cifrar** con la configuración y, si quieres, los secretos: bórralo en cuanto no haga falta. Los guardados sin *Ver después en Nexus* no se ven ni se exportan.

Cada passkey se activa una vez, en *Ajustes → Seguridad → Passkeys → Ver secretos*. No todas pueden abrir secretos: depende del navegador y del dispositivo. Si la tuya no puede, usa otra o el código de recuperación.

## Si algo falla

| Mensaje | Qué hacer |
| --- | --- |
| GitHub no da permiso | Da acceso a `nexus-config` a la GitHub App |
| Falta registry.yaml en nexus-config | Crea el archivo en la rama por defecto |
| nexus-config tiene que ser privado | Cámbialo en los ajustes del repositorio |
| Falta conectar el servidor | [Conéctalo](#conectar-el-servidor) |
| PRE ya está en otro servidor | Conecta el mismo servidor de antes. Si no tiene nada publicado, se puede sustituir |
| El servidor no acepta esta versión | La firma no es de una passkey aceptada, o es más antigua que la aplicada |
| Las claves de nexus-config no son las tuyas | Alguien ha cambiado las claves de `registry.yaml` fuera de Nexus. Mira el historial del archivo antes de seguir |
| Hay cambios sin firmar en GitHub | Alguien ha editado el entorno fuera de Nexus. Deshaz ese cambio en GitHub para poder publicar |
