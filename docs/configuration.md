# Configuración y secretos de cada entorno

Nexus gestiona las variables de los componentes con **servidor propio**: verlas, cambiarlas, compararlas, importarlas, exportarlas y volver a una versión anterior. Vercel, Render y las apps móviles no usan este apartado.

Las variables viven en `nexus-config`, un repositorio privado tuyo en GitHub. La configuración va en claro y cada secreto, cifrado con [age](https://age-encryption.org) en tu navegador. Cómo se protege está en [la arquitectura](architecture.md#secretos).

> [!IMPORTANT]
> Publicar en Nexus no cambia el servidor. Lo publicado queda firmado en `nexus-config`, y es el servidor quien tiene que comprobar la firma, descifrarlo con su clave y escribir su `.env`. La herramienta que lo hace no forma parte de este repositorio y las plantillas de Nexus no la instalan.

## Preparar el repositorio

1. Crea un repositorio **privado** llamado `nexus-config` en la misma cuenta u organización que el repositorio del componente.
2. Da acceso a ese repositorio a la GitHub App de Nexus.
3. Crea en el servidor un par de claves age para cada entorno. La privada no sale de allí.
4. Añade `registry.yaml` en la raíz, con la clave pública de cada entorno:

```yaml
version: 1
projects:
  tienda:
    services:
      api:
        repo: ejemplo/tienda-api
        environments:
          pre: { recipient: age1… }
          pro: { recipient: age1… }
```

`tienda` y `api` son los nombres del proyecto y del servicio en `nexus-config`. `repo` es el repositorio del componente en Nexus. Si varios servicios comparten repositorio, Nexus elige el que se llama como el componente.

Cuando Nexus lo encuentra, *Configuración* aparece en la página del componente.

## Crear el código de recuperación

Hace falta antes de guardar el primer secreto. Está en *Ajustes → Seguridad → Passkeys → Código de recuperación*, y Nexus también lo ofrece al importar.

Son 30 caracteres que abren todos los secretos si se pierden las passkeys. Nexus no los guarda, así que apúntalos en más de un sitio. En la misma pantalla se comprueba y se cambia. Al cambiarlo se vuelven a cifrar y a firmar todos los entornos.

Al crearlo, Nexus escribe su clave pública en `registry.yaml`.

## Decir qué necesita la aplicación

El `nexus.yaml` del repositorio de la aplicación declara sus variables, sin valores. El servicio se llama igual que en `registry.yaml`. Con él, Nexus avisa de las que faltan y no deja guardar en claro un secreto.

```yaml
version: 1
services:
  api:
    variables:
      LOG_LEVEL:
        default: info
      DATABASE_URL:
        secret: true
      ENCRYPTION_KEY:
        secret: true
        view: never
      JWT_PRIVATE_KEY:
        secret: true
        file: true
      SENTRY_DSN:
        secret: true
        optional: true
```

| Campo | Efecto |
| --- | --- |
| `secret` | Se guarda cifrada |
| `view: never` | Nadie puede verla desde Nexus, ni con la passkey |
| `file` | Su valor es un archivo entero, como un certificado |
| `optional` o `default` | No cuenta como que falta |

No hay que escribirlo a mano: al importar un `.env`, *Crear nexus.yaml* lo propone en una PR.

## Importar un `.env`

En *Configuración → Importar*, elige el entorno y el archivo. El navegador lo lee y separa la configuración de los secretos; lo que no es claramente inofensivo se propone como secreto. Revisa el tipo de cada variable antes de guardar, porque la configuración se publica en claro.

Lo importado queda como cambios sin publicar.

## Publicar

Los cambios se acumulan hasta que los publicas en *Revisar*, con una passkey. Cada publicación crea una versión en un solo commit de `nexus-config`.

En *Versiones* está el historial. *Recuperar* prepara sus valores como cambios sin publicar, para revisarlos antes. No se puede volver a una versión cifrada para otras claves, como las anteriores a un cambio del código de recuperación.

## Ver y exportar

Ver un secreto pide la passkey cada vez, y se tapa a los 30 segundos. *Exportar* descarga un `.env` **sin cifrar** con la configuración y, si quieres, los secretos: bórralo en cuanto no haga falta. Los marcados con `view: never` no se ven ni se exportan.

Cada passkey se activa una vez, en *Ajustes → Seguridad → Passkeys → Ver secretos*. No todas pueden abrir secretos: depende del navegador y del dispositivo. Si la tuya no puede, usa otra o el código de recuperación.

## Si algo falla

| Mensaje | Qué hacer |
| --- | --- |
| GitHub no da permiso | Da acceso a `nexus-config` a la GitHub App |
| Falta registry.yaml en nexus-config | Crea el archivo en la rama por defecto |
| nexus-config tiene que ser privado | Cámbialo en los ajustes del repositorio |
| Falta este componente en registry.yaml | Añade su `repo` y ese entorno |
| Las claves de nexus-config no son las tuyas | Alguien ha cambiado las claves de `registry.yaml` fuera de Nexus. Mira el historial del archivo antes de seguir |
| Hay cambios sin firmar en GitHub | Alguien ha editado el entorno fuera de Nexus. Deshaz ese cambio en GitHub para poder publicar |
