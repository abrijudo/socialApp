# SocialApp Pro

Backend Express con API para mensajer�a/servidores/voz y despliegue como SPA servida desde `frontend-v2/dist`.

## Stack

- Node.js + Express
- Supabase (auth, DB, storage)
- LiveKit (voz/video)
- Playwright (E2E)

## Estructura actual

```txt
backend/
  app.js
  middleware/
  routes/
  services/
frontend-v2/         # SPA (Vite/React)
supabase/
  schema.sql
  migrations/
scripts/
  test-api.js
  run-all-tests.mjs
server.js
playwright.config.js
```

## Variables de entorno

Copia `.env.example` a `.env` y completa:

```bash
LIVEKIT_URL=wss://tu-proyecto.livekit.cloud
LIVEKIT_API_KEY=APIxxxxxxxxxxxxx
LIVEKIT_API_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
SUPABASE_URL=https://tu-proyecto.supabase.co
SUPABASE_ANON_KEY=eyJ...
SUPABASE_SERVICE_ROLE_KEY=eyJ...
```

## Base de datos

- Base inicial: `supabase/schema.sql`
- Evoluci�n incremental: `supabase/migrations/*.sql`

### Arranque en un proyecto Supabase vacío

1. Ejecuta `supabase/schema.sql` primero: contiene las tablas base que requiere la primera migración.
2. Aplica todas las migraciones de `supabase/migrations/` en orden ascendente de nombre. El esquema espera los roles, `auth.uid()` y la publicación Realtime que trae un proyecto Supabase.
3. Tras configurar el backend, entra como invitado, crea un servidor desde la aplicación y usa una invitación para incorporar a otra cuenta. El arranque de sesión ya no asigna automáticamente un servidor.

No ejecutes el esquema base sobre una base existente solo porque falle una migración. Primero identifica qué cambios ya están aplicados y haz una copia si vas a migrar esa base.

### Prueba descartable de esquema y RPC

En PowerShell, instala el motor de pruebas fuera del repositorio y ejecuta el script:

```powershell
$smoke = Join-Path $env:TEMP 'discord-db-smoke'
npm install --prefix $smoke --ignore-scripts --no-audit --no-fund @electric-sql/pglite@0.3.15
$env:PGLITE_PACKAGE = Join-Path $smoke 'node_modules/@electric-sql/pglite'
node scripts/smoke-supabase.cjs
```

La prueba usa PostgreSQL embebido en memoria, roles de prueba y datos ficticios. Verifica el esquema desde cero, la creación de servidor, los canales iniciales, el canje y los reintentos, sin usar `.env` ni conectarse a Supabase. No sustituye una prueba con Supabase Auth o Realtime reales.


## Desarrollo local

```bash
npm install
npm run dev
```

App/API en [http://localhost:3000](http://localhost:3000).

## Tests

```bash
npm run test       # API
npm run test:e2e   # Playwright
npm run test:all   # API + E2E
```

## Build frontend

Si quieres servir la SPA real, debe existir build en `frontend-v2/dist`.

```bash
cd frontend-v2
npm install
npm run build
```

Sin build, el servidor devuelve `503` en rutas web.
