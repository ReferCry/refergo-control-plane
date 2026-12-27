# ReferGo Control Plane

[![CI & Deploy](https://github.com/ReferCry/refergo-control-plane/actions/workflows/ci-deploy.yml/badge.svg)](https://github.com/ReferCry/refergo-control-plane/actions/workflows/ci-deploy.yml)
![Node](https://img.shields.io/badge/node-%3E%3D22-339933)
![PostgreSQL](https://img.shields.io/badge/postgresql-17-4169E1)

> **Demo en vivo:** [https://refergo-ops.refer-pc.dev](https://refergo-ops.refer-pc.dev) — Entorno de pruebas aislado sin inicio de sesión (`SYNTHETIC TEST FIXTURE — NO REAL PII`).
> **Idioma:** [English (README.md)](./README.md) | Español

## Descripción general

`ReferGo Control Plane` es un panel operativo *full-stack* independiente para la plataforma de envíos B2B por WhatsApp de ReferGo. Los visitantes acceden directamente a una sesión aislada de `45` minutos (`demo_session_id`) respaldada por un esquema *Overlay Delta* (`refergo_ops`) sobre una base PostgreSQL 17 inmutable (`refergo_bot`), sin conexión con la red de producción de `n8n` ni datos reales de clientes.

El repositorio también funciona como la plantilla base reutilizable en TypeScript (`Fastify v5` + `Zod` + `OpenAPI 3.1` + `Drizzle ORM` + `pino`) para proyectos posteriores del portafolio sin acoplamiento de paquetes npm entre repositorios.

## Glosario del dominio

Términos peruanos de logística y pagos utilizados en la interfaz, la API y los datos sintéticos:

*   **Yape:** Billetera móvil instantánea peruana (BCP) utilizada para transferencias en PEN mediante QR o número celular.
*   **Plin:** Red interoperable peruana de pagos instantáneos móviles que conecta a los principales bancos locales en PEN.
*   **Shalom:** Empresa peruana de mensajería y carga nacional con una red de agencias en todo el país.
*   **Olva:** Operador logístico y courier nacional peruano (`Olva Courier`) con puntos de recojo urbanos y provinciales.
*   **DNI:** *Documento Nacional de Identidad* — número de identificación nacional peruano de 8 dígitos (solo `12345678` sintético en los datos de prueba).

## Arquitectura

La SPA estática se sirve desde Cloudflare Workers Static Assets (`0 MB` de RAM en el VPS). La API (`p1-api`) se conecta a `dokploy-network` para el *ingress* de Traefik y a la red interna `p1_net` para acceder a la base de datos. `p1-postgres` se conecta exclusivamente a `p1_net`, sin puertos publicados en el host ni redes o credenciales compartidas con `n8nwithpostgres` de producción.

```mermaid
flowchart LR
    user["Navegador del visitante"] -->|"HTTPS"| ui["Cloudflare Workers Static Assets (refergo-ops.refer-pc.dev)"]
    user -->|"HTTPS Full (strict)"| cf["Proxy Cloudflare (refergo-ops-api.refer-pc.dev)"]

    subgraph dokploy_net ["dokploy-network (ingress compartido)"]
        traefik["Dokploy Traefik v3 (ingress + CF Origin CA / AOP mTLS)"]
        api["p1-api: node:22-slim / Fastify v5 (Swarm 256M, heap 128M, pool max: 5)"]
    end

    subgraph p1_internal ["p1_net (solo interna)"]
        db["p1-postgres: postgres:17-alpine (Swarm 384M)"]
    end

    subgraph n8n_internal ["Red interna de n8n producción (desconectada)"]
        n8n["n8nwithpostgres (aislado)"]
    end

    cf -->|"CF Origin CA + AOP mTLS"| traefik
    traefik --> api
    api -->|"p1_net"| db
    db -->|"host docker exec"| backup["Cron host: pg_dump -Fc (04:30 UTC, 14d)"]
    backup --> r2["Cloudflare R2 (dokploy-backups-refer)"]
```

## Características principales

*   **Sandbox *Overlay Delta* sin inicio de sesión:** Cookie firmada `__Host-refergo_demo` (TTL de `45m`, `HMAC-SHA256`, `timingSafeEqual`, rotación con doble clave) que aísla visitantes concurrentes en `refergo_ops` mientras `refergo_bot` permanece de solo lectura para `p1_app`.
*   **Bloqueo de toma humana y triaje de escalaciones IA:** Flujo `OPEN -> HANDLED | DISMISSED`, preservación con `GREATEST()` de bloqueos previos de `45m`, liberación temprana auditada (`override_kind = 'RELEASE'`) y parámetros `:sessionKey` opacos con `AES-256-GCM`.
*   **Explorador de agencias y auditoría de entregas:** Ordenamiento por distancia Haversine parametrizada en SQL (sin PostGIS), búsqueda en español insensible a acentos, filtros explícitos para coordenadas `NULL` / `needs_review`, resolución de `failed_deliveries` e inspección de ejecuciones `aborted_circuit_breaker`.
*   **Revisión sintética de pagos (P1, controlada por *flag*):** Rutas OpenAPI registradas incondicionalmente para validar comprobantes sintéticos con marca de agua de `Yape`/`Plin` (`VERIFIED` / `REJECTED_FRAUD` con protección optimista CAS `409 Conflict`), activables con `ENABLE_PAYMENT_REVIEWS`.
*   **Observabilidad y endurecimiento:** Correlación `X-Request-Id`, **14** rutas de redacción de PII en `pino` + saneamiento de `req.url`, errores RFC 9457 `application/problem+json`, validación CSRF exacta por `Origin` + `Content-Type: application/json`, límites de tasa por IP/sesión/global y limpieza acotada de sesiones expiradas.

## Inicio rápido local (DB + API en 1 comando)

No se requieren credenciales de producción ni claves de API externas. Levante PostgreSQL 17, cargue las 5 migraciones SQL ordenadas de ReferGo, inicialice los roles de mínimo privilegio (`p1_app`, `p1_backup`), ejecute las migraciones Drizzle de `refergo_ops`, aplique los permisos e inicie `p1-api` en un solo comando:

```bash
docker compose -f docker-compose.local.yml up --build
```

Verifique la API en ejecución:

```bash
curl -s http://localhost:3000/healthz
curl -s http://localhost:3000/readyz
```

Para ejecutar el frontend React + Vite localmente contra `p1-api` (en una segunda terminal):

```bash
pnpm install
VITE_API_BASE_URL=http://localhost:3000 pnpm --filter @refergo/web dev
```

Abra `http://localhost:5173`. Para detener y eliminar los contenedores locales:

```bash
docker compose -f docker-compose.local.yml down -v
```

## Estructura del repositorio

```text
refergo-control-plane/
  apps/
    api/        # API Fastify v5, migraciones Drizzle refergo_ops, suites Vitest
    web/        # SPA React + Vite, cliente OpenAPI generado, pruebas E2E Playwright
  deploy/       # Stack Swarm, script de respaldo R2 nocturno, refresco de marcas de tiempo
  docs/
    adr/        # Registros de decisiones de arquitectura (0001, 0002)
    designs/    # Documento de diseño
    runbook.md  # Carga inicial, TLS/mTLS, rollback, rotación de secretos, simulacro pg_restore
  scripts/      # Escáner de lista de denegación de PII
  sql/          # 5 migraciones SQL ordenadas de ReferGo, semillas y scripts de roles/permisos
  openapi.yaml  # Contrato OpenAPI 3.1 generado desde esquemas Zod
```

## API y verificación de contrato

Las **18** rutas (`17` rutas de API/salud en `openapi.yaml` más `GET /openapi.json` con `schema: { hide: true }`) se derivan de esquemas Zod. Regenere, valide con Redocly y verifique que no exista deriva:

```bash
pnpm openapi:check
```

## Pruebas y seguridad

```bash
./scripts/check-pii-denylist.sh
pnpm -r typecheck
pnpm lint
pnpm --filter @refergo/api test:coverage
pnpm --filter @refergo/web test:e2e
```

*   `test:coverage` se ejecuta contra PostgreSQL 17 usando el rol de mínimo privilegio `p1_app` y exige `>= 85%` de cobertura de ramas en `src/modules`, `src/http` y `src/observability`.
*   `test:e2e` ejecuta Playwright en escritorio (`1280x800`) y móvil (`390x844`) contra una instancia real de `p1-api` + PostgreSQL 17 + SPA compilada.

## Operación y documentación

*   [Documento de diseño](./docs/designs/refergo-control-plane.md)
*   [Manual de operaciones (Runbook)](./docs/runbook.md) — Carga inicial, tareas cron del host (`backup-p1-r2.sh`, `refresh-demo-timestamps.sh`), Cloudflare Origin CA / AOP mTLS, rollbacks GHCR `:<git-sha>`, rotación de secretos y simulacro `pg_restore`
*   [ADR 0001 — Chasis backend Fastify v5](./docs/adr/0001-fastify-v5-chassis.md)
*   [ADR 0002 — Aislamiento de sandbox Overlay Delta](./docs/adr/0002-overlay-delta-sandbox-isolation.md)
