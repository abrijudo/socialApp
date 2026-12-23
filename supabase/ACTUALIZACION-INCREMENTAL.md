# Actualización local sin reiniciar Supabase

Para el proyecto **ya existente** cuyo panel registra `add_friendships` como última migración, con la versión remota `20260422045916` (distinta del archivo local). Comprobar el inventario de solo lectura y las diferencias reales antes de aplicar nada. No ejecutar `schema.sql`, no volver a enviar en bloque las migraciones antiguas y no hacer un reset de la base compartida.

`node scripts/build-socialclub-db-upgrade.cjs` genera el SQL de las fases en memoria y lo imprime; no se conecta a ninguna base. El paquete tiene precondiciones, un límite de espera de bloqueos y una transacción para que un error revierta el lote. Comprueba el destino, la copia recuperable y el ensayo aislado antes de usarlo. La ejecución manual de SQL no registra automáticamente cada archivo en el historial remoto; reconciliar el historial solo tras comprobar el resultado, sin fingir aplicaciones.

## Fase 1: datos y acceso del espacio privado

Aplicar primero los archivos pendientes en este orden, preferiblemente con un gestor que registre cada migración:

1. `20260423120000_rls_scoped_read_policies.sql`
2. `20260424120000_link_metadata_cache.sql`
3. `20260425120000_dm_messages_parent_message_id.sql`
4. `20260905120000_realtime_message_reactions.sql`
5. `20261215180500_redeem_invitation.sql`
6. `20261215181500_create_friend_server.sql`
7. `20261215182500_membership_lookup_indexes.sql`
8. `20261215183500_private_workspace_rls.sql`

La última habilita RLS en canales, mensajes, perfiles y membresías; deja la escritura en el backend. El helper privado obtiene el ID de la sesión, con `search_path` fijo y sin consultarse a sí mismo a través de RLS. El rol con que se ejecute debe ser el propietario de las tablas o un rol de migración confiable con `BYPASSRLS`, y no debe cambiarse el propietario del helper a un rol de la app.

## Fase 2: DM y Realtime

Aplicar inmediatamente `20261215184500_dm_rls_realtime.sql` en la misma ventana de mantenimiento. Si la primera fase se aplica archivo por archivo, la política DM histórica autorreferente puede afectar temporalmente a suscripciones hasta que termine la segunda fase. Se requiere la publicación existente `supabase_realtime` (propia de Supabase). La migración solo añade las tablas que faltan; no quita las ajenas.

Repetir el inventario sin leer filas, comprobar RLS, columnas/RPC/publicaciones y sus grants, y probar con dos cuentas de prueba autorizadas el historial, los estados de membresía y los mensajes nuevos. La búsqueda de perfiles por nombre sigue disponible a cuentas autenticadas por compatibilidad; no está abierta a anónimos. Los eventos DELETE de Postgres Changes pueden no incluir más que claves, independientemente de las políticas: no asumir que el filtrado por columnas de borrado funciona igual que INSERT/UPDATE.

En la base real, guardar copia y verificar estado antes y después; estas instrucciones no ejecutan ninguna migración. El smoke local prueba SQL/roles/lecturas, no entrega WebSocket real.

