# ZuriApp — Reglas de Ingeniería

Aplica a **todo cambio** sin sumar violaciones; deuda ajena solo si entra en alcance.
- **Fuente de verdad:** código vigente (`server/`, `client/`). `.specs/` tiene diseños/tareas (propuestos/históricos): verifica contra código.
- **Conflicto/ambigüedad:** si `.specs/`, `AGENTS.md` y el código divergen, verifica en código y repórtalo; ante ambigüedad de negocio o cambio destructivo, pregunta.

## 1. Seguridad No Negociable (Backend)
- **Input/NoSQL:** valida `body`/`params`/`query` con `validateSchema` (`server/middleware/validate.middleware.ts` + `server/schemas/`) y ObjectIds con `validateObjectId` (`server/middleware/validate-object-id.middleware.ts`). NUNCA pases `req.body`/`req.query` sin validar a Mongoose ni `new RegExp(input)` sin `escapeRegex` (`server/utils/regex.ts`).
- **CSRF en cookies:** aplica `verifyCsrfOrigin` (`server/middleware/csrf-origin.middleware.ts`) en TODA mutación con cookie: PWA (`/api/pwa/*`, rutas PWA `/api/replacement-offers/*`) y Desktop (`/api/auth/{refresh,logout}`).
- **Rutas públicas sin cookie:** endpoints pre-auth (ej. `/api/auth/{login,reset-password}`, `/api/pwa/auth/{request-otp,verify-otp}`) omiten CSRF pero SIEMPRE llevan `authLimiter` + `validateSchema`.
- **Auth/RBAC Desktop (`/api/*`):** exige `server/middleware/authentication.middleware.ts` + `requirePermission`/`requireAdmin`, jerarquía `req.staff.roleId.level > target.roleId.level` (`Staff`/`Account`/`TurnAssignment`) y `checkPeriodLock(...)` (`server/middleware/period-lock.middleware.ts`, helper en controlador) en períodos cerrados.
- **Anti-IDOR PWA:** bajo `server/middleware/portal-auth.middleware.ts`, filtra SIEMPRE por `req.staff._id` del JWT; ignora `staffId`/`userId` del cliente.
- **Socket.IO:** emite solo vía `server/services/socket.service.ts` hacia salas unidas y autorizadas en `server/config/socket.ts`; NUNCA importes `io` directo ni uses `io.emit(...)` global con alcance de servicio/usuario.
- **Entornos:** lee env solo en `server/config/env.config.ts`; registra vars en `.env.example` y obligatorias de `staging`/`production` en `requiredEnvVars` (`validateDeployedEnv()`). En `local`, APIs externas son simuladas salvo opt-in `ALLOW_REAL_EXTERNAL_APIS`; `ALLOW_DEV_MOCKS` nunca aplica en `production`.
- **Secretos y PII:** NUNCA commitees `.env`, tokens ni llaves VAPID. Fuera de `env.isLocal`, enmascara con `maskPhone`/`maskRut` (`server/utils/mask.util.ts`) y NUNCA loguees OTPs/`resetLink`/tokens. Redacta secretos en `job.data` solo tras completar o agotar reintentos (`sanitizeJobData`, `server/queues/email.queue.ts`).
- **PDFs y S3:** escapa HTML al interpolar datos en Puppeteer; S3 (RustFS local vía `AWS_ENDPOINT`) siempre privado con URL prefirmada corta (`server/config/s3.client.ts`) tras validar permisos/Anti-IDOR.

## 2. Arquitectura, Código Limpio y Contratos (`server/`)
- **Capas:** `routes → validateSchema(Zod) → controllers → services → models`. Sin DDD, lógica en controladores ni Mongoose en rutas.
- **Errores y logs:** lanza `AppError` (`server/errors/app-error.ts`) + `next(error)` → `server/middleware/errorHandler.middleware.ts`; loguea vía `server/config/logger.config.ts` (NUNCA `console.*`; sin `catch` vacíos: delega o loguea + Sentry).
- **Calidad TS y alcance:** TS estricto (sin nuevos `any`; usa `unknown`); cero código muerto/comentado; diff mínimo al alcance; justifica deps `npm`.
- **Contrato API:** nuevos/v2 `{ success: true, data }` (o `{ success: true, message, ... }`), error `{ success: false, message, errors? }`; preserva legacy salvo refactor coordinado con `client/`.

## 3. Escalabilidad, Confiabilidad y Datos (`server/`)
- **Atomicidad:** `findOneAndUpdate` condicional en mutaciones/race conditions de 1 colección; `session` (transacción Mongoose) solo en mutaciones multi-colección sin I/O externo (`Staff`+`Account`, adjudicación+cascada, sustituciones). NUNCA envuelvas Puppeteer/S3/HTTP en `session` (cierre mensual = job BullMQ idempotente).
- **BullMQ vs Cron:** expiraciones exactas, reintentos e I/O pesado en `server/queues/` (idempotentes, `attempts`/`backoff`, `removeOnComplete`/`removeOnFail`). `node-cron` (`server/jobs/`) solo barridos periódicos (diarios/mensuales) con `{ timezone: "America/Santiago" }`, sin arrancar workers/crons en `env.isTest` al importar `server/app.ts`.
- **BD, caché y recursos:** consultas indexadas (sin N+1), `.lean()`, `.select()`, paginación; invalida caché Redis (`server/config/redis.config.ts`) tras mutaciones de turnos/reemplazos/dashboard; timeouts HTTP; `browser.close()` en `try/finally`.
- **Resiliencia:** fallos en WhatsApp/Email/Web Push NUNCA revierten transacciones (captura, loguea, Sentry).
- **Schemas y migraciones:** cambios compatibles hacia atrás (campo opcional o `default`); NUNCA renombres/borres campos en producción sin migración idempotente en `server/migrations/`.

## 4. Invariantes de Dominio (Hospitalario Chile)
- **Fechas/TZ:** SIEMPRE `America/Santiago` en turnos, crons, reportes y Quiet Hours (`22:00–07:00`). Fechas calendario en `YYYY-MM-DD` o `timeZone: 'UTC'`.
- **Entidades:** `Staff` ≠ `Account`; marco legal vía `getLegalFramework` (`server/utils/legal-framework.util.ts`); NUNCA `serviceId` en `Staff`.
- **Turnos y `HONORARIO`:** `TurnAssignment.end_date` obligatorio; pertenencia `{ service, start_date: { $lte: rangeEnd }, end_date: { $gte: rangeStart } }`; sin enums de patrón en `TurnType` (`secuencia[]`). `HONORARIO`: jornadas SIEMPRE desde `Replacement` (NUNCA `TurnAssignment`).
- **Soft delete y auditoría:** `Staff`: `isDeleted: false`; catálogos (ej. `Service`/`Position`/`Role`/`TurnType`/`TurnSigla`): `deleted_at: null`; `Replacement`: `status !== 'ANULADO'` (mayúscula). Sincroniza `*_AUDIT_FIELDS`, `server/config/audit.registry.ts` y `server/constants/audit.constants.ts`.
- **Privacidad PWA:** NUNCA expongas `id_saliente`, `rut_saliente`, `nombre_saliente`, `apellido_saliente` ni `motivo` en `/api/pwa/*` ni rutas PWA `/api/replacement-offers/*`.
- **Fronteras de producto:** sin SIRH, remuneraciones ni cambios entre pares; `/portal` sin KPIs gerenciales/de servicio ni alertas (`NORM-*`/`OPS-*`).

## 5. Frontend (`client/`), Quality Gates y Git
- **Vue 3 y modularidad:** `<script setup lang="ts">`, `defineProps`/`defineEmits` tipados e `import type` (`verbatimModuleSyntax`). Estado/lógica en `client/src/stores/` y `client/src/composables/`. Axios `withCredentials: true` (`client/src/config/axios.ts` desktop; `client/src/services/portal.service.ts` PWA); sockets vía `client/src/plugins/socket.ts`. 4 estados async (`Loading`/`Empty`/`Error`/`Success`).
- **Seguridad Frontend:** protege `/app/*` (`meta.requiresAuth`), `/portal/*` salvo `/portal/login` (`portalAuthGuard`) y bolsa (`meta.requiresHonorario`) en `client/src/router/index.ts`. Evita `v-html` (usa `{{ }}`; si es imprescindible, sanitiza con librería auditada). NUNCA tokens/PII en `localStorage` ni `persist: true` (PWA usa cookie `httpOnly`; desktop usa `sessionStorage` en `client/src/stores/auth.store.ts`). Los guards son UX; autorización real en backend.
- **Tests:** cubre cambios (`server/tests/` Vitest+Supertest; `client/src/**/*.test.ts` con `vi.mock`/stubs en `v-calendar`/`v-select`; `client/tests/e2e/` Playwright).
- **DoD** *(paquete tocado; PowerShell 5.1: `;` + `$LASTEXITCODE`, sin `&&` ni `npm test` watch)*:
  - `server/`: `npm run type-check`; `npx vitest run` (`<ruta>` al iterar).
  - `client/`: `npm run type-check`; `npx vitest run`; `npx eslint <archivos .ts/.vue tocados> --ignore-path .gitignore`; `npm run build-only` (Vite/router).
- **Git/infra:** `feature/* → stage → main`. NUNCA `git push --force`, commit en `main`/`stage`, migraciones destructivas ni `docker compose down -v` sin permiso.
- **Verificación final:** antes de entregar, confirma cumplimiento de Seguridad, Dominio y DoD.
