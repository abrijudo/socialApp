# Modelo de datos de Social Club

## Quién guarda qué

| Área | Fuente de verdad | Responsabilidad |
| --- | --- | --- |
| Cuenta y sesión | Supabase Auth | Identidad, correo y credenciales. PostgreSQL de la app solo necesita el ID autenticado. |
| Perfil | `profiles` | Nombre visible, nombre de usuario, avatar, bio y última sesión. Volver a entrar no debe sobrescribir el perfil. |
| Servidores privados | `servers`, `server_members`, `channels`, `channel_permissions`, `invitations` | La membresía controla acceso. Cada canal pertenece a un servidor. Crear servidor con propietario y canales iniciales, o canjear una invitación, son operaciones atómicas. |
| Texto y directos | `messages`, `message_reactions`, `dm_channels`, `dm_participants`, `dm_messages` | El historial persistente vive en PostgreSQL. Un DM se presenta a partir de sus participantes, no de la membresía de un servidor. Los binarios van en Storage cuando se usa subida de archivos. |
| Micrófono y pantalla | LiveKit | Transporte de medios y participantes conectados. PostgreSQL decide quién puede conectar y qué fuentes puede publicar; no almacena audio ni vídeo en vivo. |

## Mejoras incrementales locales

- La migración `20261215182500_membership_lookup_indexes.sql` añade tres índices no únicos para consultas existentes: selección inicial de servidor, bandeja de DMs y recuento de servidores por creador. Las claves actuales empiezan por servidor o conversación y no sirven igual de bien para las consultas que empiezan por usuario.
- No hace falta renombrar tablas, cambiar tipos, borrar filas ni recrear un proyecto existente. Los índices admiten datos históricos y no cambian permisos. En una base grande, comprobar tamaño y programar la creación fuera de horas punta: los índices normales pueden bloquear escrituras mientras se crean.
- El esquema de una instalación vacía se carga con `schema.sql` y luego las migraciones ordenadas, como indica el README. Para una base existente, comprobar primero el inventario y los cambios aplicados.

## Pendiente, no incluido en esta migración

- Paginación de mensajes por cursor compuesto `(created_at, id)`: evita saltos cuando dos filas comparten el mismo instante. Requiere coordinar API, cliente e índices.
- Vincular cada respuesta al mensaje padre del mismo canal en la propia base: auditar históricos y definir qué hacer con referencias inconsistentes antes de añadir la restricción.
- Sustituir búsquedas de texto que escanean el historial por búsqueda indexada cuando el volumen y el idioma lo justifiquen.
- Confirmar políticas, backfill, cuotas y rendimiento sobre un entorno de pruebas representativo. No se ha aplicado esta migración al Supabase real.
