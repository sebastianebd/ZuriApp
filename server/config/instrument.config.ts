import * as Sentry from "@sentry/node";
import { nodeProfilingIntegration } from "@sentry/profiling-node";
import env from "./env.config";

// Inicialización Temprana de Sentry
// Debe ser importado antes de cualquier otro módulo para instrumentar correctamente
// las llamadas a bajo nivel (http, db, etc.). Solo activo en entornos desplegados (staging y production).
if (env.isDeployed) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    integrations: [nodeProfilingIntegration()],
    release: "zuri-app@1.0.0",
    environment: env.APP_ENV, // Separa "staging" de "production" en Sentry
    tracesSampleRate: env.isProduction ? 0.2 : 1.0,
    profilesSampleRate: env.isProduction ? 0.2 : 1.0,
  });
}
