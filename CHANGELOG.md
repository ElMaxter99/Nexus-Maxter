# Changelog

## [v1.14.1] - 2026-12-30
### Funciones
- Quitar nexus.yaml y avisar en PRO de lo que tiene PRE (#124)

## [v1.14.0] - 2026-12-30
### Funciones
- Enseñar la foto real del bot y cerrar los avisos con muletillas (#120)
- Mezclar una rama en PRE desde Nexus (#121)
- Enseñar PRE y PRO a la vez (#119)

## [v1.13.2] - 2026-12-30
### Funciones
- No desplegar si falta una variable (#115)

### Arreglos
- Ajustar los nombres largos en la barra de estado (#118)

## [v1.13.1] - 2026-12-30
### Cambios
- Actualizar las imágenes del README (#117)
- Poner al día el README y las guías (#116)

## [v1.13.0] - 2026-12-30
### Funciones
- Ver, exportar y recuperar los secretos (#114)
- Importar un .env en la configuración de un entorno (#113)

## [v1.12.0] - 2026-12-29
### Funciones
- Leer y publicar la configuración de cada entorno (#111)

## [v1.11.0] - 2026-12-29
### Cambios
- Fijar las acciones por commit y explicar cómo proteger master (#110)

## [v1.10.3] - 2026-12-29
### Funciones
- Enseñar los cambios al crear una versión y escribirlos en CHANGELOG.md (#108)
- Crear y desplegar una versión cuando pase la CI (#109)

## [v1.10.2] - 2026-12-29
### Funciones
- Mantener en la lista los programados que aún pueden desplegar (#107)

## [v1.10.1] - 2026-12-29
### Funciones
- Proponer los paquetes nuevos de las organizaciones donde ya publica la cuenta (#105)
### Arreglos
- Desplegar a su hora la versión creada a mano después de la hora de crear (#106)
### Cambios
- Añadir el changelog con todas las versiones (#104)

## [v1.10.0] - 2026-12-29
### Funciones
- Reconocer cuándo npm rechaza el publicador (#101)
- Avisos del superadmin (#102)
- Publicar la primera versión de un paquete nuevo en npm (#103)

## [v1.9.7] - 2026-12-28
### Funciones
- Avisar en la app instalada (#100)

## [v1.9.6] - 2026-12-28
### Funciones
- Barra de estado en los proyectos y sus componentes (#99)

## [v1.9.5] - 2026-12-28
### Funciones
- Actualizar la app antes de seguir si es más antigua que Nexus (#97)
- Marcar en el menú solo la sección actual (#98)

## [v1.9.4] - 2026-12-28
### Funciones
- Repetir solo el trabajo de la CI que falla o se corta (#96)

## [v1.9.3] - 2026-12-28
Sin cambios

## [v1.9.2] - 2026-12-28
### Cambios
- Hacer que la CI tarde menos (#94)
- Arreglar la prueba de volver atrás en Vercel y Render (#95)

## [v1.9.1] - 2026-12-28
### Funciones
- Unir en un historial las versiones de cada proyecto (#90)
- Contar «por desplegar» solo lo que PRO no tiene (#91)
- Decir en la vista de Nexus si está libre u ocupado (#92)
- Agrupar los ajustes en Cuenta, Seguridad, Avisos, App y Conexiones (#93)

## [v1.9.0] - 2026-12-28
### Funciones
- Regla de horas para los programados de los proyectos (0.35) (#88)
- Reunir en un historial todas las versiones de Nexus (#89)

## [v1.8.0] - 2026-12-28
### Funciones
- Desplegar a su hora la versión creada a mano (#86)
- Guardar quién crea, despliega y programa Nexus (#87)

## [v1.7.0] - 2026-12-28
### Funciones
- Actualizar Nexus solo, sin avisos (#83)
- Reglas y días distintos para los programados de Nexus (#84)

### Cambios
- Arreglar la prueba de la CI que falla a veces (#85)

## [v1.6.0] - 2026-12-28
### Funciones
- Enviar el código al poner el último número (#80)
- Ver y cortar la CI al crear la versión de un proyecto (#82)

### Cambios
- Arreglar la prueba de elegir workflow que falla a veces (#81)

## [v1.5.0] - 2026-12-28
### Funciones
- Encontrar el repositorio de una librería aunque npm lo nombre mal (#75)
- Historial de lo programado en proyectos y en Nexus (#76)
- Seguir desplegando aunque se cierre la app (#77)
- Ver y cortar la CI al crear una versión de Nexus (#79)

### Arreglos
- Crea el tag de la versión sobre el commit, como pide GitHub (#78)

## [v1.4.0] - 2026-12-27
### Funciones
- Cambiar de cuenta desde las dos listas (#73)
- Decir qué falla de verdad al comprobar un componente (#74)

## [v1.3.0] - 2026-12-26
### Funciones
- Menú del superadmin: Nexus con pantalla propia y Correo en Integraciones (#70)
- Programa crear versiones y desplegarlas (#71)
- Programa crear y desplegar versiones de Nexus (#72)

## [v1.2.1] - 2026-12-26
### Funciones
- Quitar todo el zoom en el móvil (#69)

## [v1.2.0] - 2026-12-26
### Funciones
- Ver y crear versiones desde cada proyecto (#67)
- Gestionar el bot de Telegram desde el superadmin (#68)

## [v1.1.0] - 2026-12-26
### Funciones
- Usar el soldadito cascanueces como icono y logo (#64)
- Soldadito animado en Proyectos y Pipeline (#65)
- Proponer la rama principal al configurar las versiones (#66)

## [v1.0.1] - 2026-12-25
### Funciones
- Diseño 0.1 aprobado y arquitectura (#1)
- Base de Nexus, sin pantallas (#2)
- Acceso propio y superadmin, sin pantallas (#3)
- Pantallas de acceso, cuenta y superadmin (#4)
- Connect GitHub, Vercel, Render and npm accounts (#5)
- Programar despliegues, reglas y correos de fallo, sin pantallas (#6)
- Preparar el despliegue en Cloudflare (#7)
- Add projects and tell what is waiting to be deployed (#8)
- Motor de plantillas de workflows (#9)
- Deploy, approve and go back (#10)
- Abrir la PR de configuración y guardar secretos (#11)
- Bring the workflow setup PR into master (#13)
- Screens to deploy, follow and go back to a version (#15)
- Pantallas de programados, reglas y avisos por correo (#16)
- Screens to add a component and update its workflows (#18)
- Screens for connections, projects, components and libraries (#19)
- Reach the workflows from the settings and remove a library (#20)
- Reutilizar la firma de la GitHub App (#21)
- Ajustes previos al primer despliegue (#22)
- Publicar librerías en npm (#23)
- Pedir «Confirma que eres tú» en más acciones (#25)
- Publicar librerías en npm: pantallas (#26)
- Entrar con passkey: lógica y API (#27)
- Programar los siete ajustes entre pantallas (#28)
- Entrar con passkey: pantallas (#29)
- Cerrar las demás sesiones al cambiar el segundo factor (#32)
- Avisar si Nexus deja de responder (#33)
- Correos de librerías con la etiqueta npm (#35)
- Poner Nexus en marcha con un solo comando (#36)
- Pedir los correos al poner Nexus en marcha (#37)
- Recuperar mejor la puesta en marcha y las copias (#38)
- Cerrar sesiones con contraseña o passkey: API (#40)
- Cerrar sesiones con contraseña o passkey: pantallas (#41)
- Gestionar usuarios desde el superadmin: API (#42)
- Hacer más claro el comando de puesta en marcha (#44)
- Entrar con QR desde el móvil (#46)
- Dejar solo GitHub y Vercel en las integraciones del superadmin (#47)
- Gestionar usuarios desde el superadmin: pantallas y correos (#49)
- Mostrar la versión de Nexus (#50)
- Usar Nexus como app y verlo sin conexión (#51)
- Saber cuándo caduca el token de Vercel (#52)
- Evitar el límite de npm al añadir librerías (#53)
- Auditoría del superadmin (#54)
- Avisar de los tokens que caducan (#56)
- Conectar varias cuentas de npm (#57)
- Añadir varios componentes seguidos y web con Vercel (#58)
- Crear versiones y tags desde Nexus (#59)
- Actualizar Nexus desde el superadmin (#60)
- Avisar también por Telegram (#61)
- Quitar el zoom por doble toque (#62)
- Cambiar entre varias cuentas sin volver a entrar (#63)

### Arreglos
- Search the whole history of versions (#17)
- Arreglar los fallos entre pantallas (#24)
- Arreglar lo encontrado antes del primer despliegue (#30)
- Arreglar la creación de cuentas y el cambio de token en setup (#39)
- Arreglar la lista de repositorios al añadir un componente (#48)

### Cambios
- Quitar detalles privados de la arquitectura (#12)
- Llevar el diseño al repositorio privado (#14)
- Probar la web con el motor de Safari (#31)
- Renovar el README (#34)
- Arreglar la prueba que falla a veces en la CI (#55)
