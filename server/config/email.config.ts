import env from "./env.config";
import logger from "./logger.config";

// Configuración de Email (Resend)
// Centraliza las credenciales y el remitente por defecto para garantizar consistencia
// en todas las comunicaciones transaccionales.
export const emailConfig = {
  get resendApiKey() {
    return env.RESEND_API_KEY;
  },
  // Remitente por Defecto
  // En desarrollo, usamos el dominio de pruebas de Resend ('onboarding@resend.dev').
  // En producción, esto DEBE ser reemplazado por un dominio verificado (ej: 'soporte@zuriapp.cl').
  get from() {
    return env.SMTP_FROM;
  },
};

// Verificación de Sanidad al inicio
if (env.isLocal && !env.ALLOW_REAL_EXTERNAL_APIS) {
  logger.info(
    "✉️  [EmailConfig] Entorno local detectado: el envío de correos opera en modo simulado por consola (no requiere RESEND_API_KEY).",
  );
} else if (!env.RESEND_API_KEY) {
  logger.warn(
    "⚠️  ADVERTENCIA DE EMAIL: No se ha detectado 'RESEND_API_KEY' en las variables de entorno. El envío de correos reales fallará.",
  );
}

