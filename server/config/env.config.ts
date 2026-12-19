import dotenv from "dotenv";
import fs from "fs";
import path from "path";

// Carga temprana de Variables de Entorno desde la raíz del monorepo
// Soporta ejecución desde ts-node (server/config) y build compilado (server/dist/config).
const rootEnvCandidates = [
  path.resolve(__dirname, "../../.env"),    // ts-node: server/config -> raíz
  path.resolve(__dirname, "../../../.env"), // build: server/dist/config -> raíz
];
const rootEnvPath = rootEnvCandidates.find((p) => fs.existsSync(p));
if (rootEnvPath) {
  dotenv.config({ path: rootEnvPath });
}
dotenv.config();

export type AppEnv = "local" | "staging" | "production";

export function resolveAppEnv(
  rawAppEnv = (process.env.APP_ENV || "").toLowerCase().trim(),
  nodeEnv = (process.env.NODE_ENV || "development").trim(),
): AppEnv {
  if (rawAppEnv === "production") return "production";
  if (rawAppEnv === "staging" || rawAppEnv === "stage") return "staging";
  if (nodeEnv === "production") return "production";
  return "local";
}

export function validateDeployedEnv(targetEnv: NodeJS.ProcessEnv = process.env): void {
  const nodeEnv = (targetEnv.NODE_ENV || "development").trim();
  const appEnv = resolveAppEnv((targetEnv.APP_ENV || "").toLowerCase().trim(), nodeEnv);
  const isDeployed = appEnv === "staging" || appEnv === "production";
  const isTest = nodeEnv === "test";

  if (!isDeployed || isTest) {
    return;
  }

  const requiredEnvVars = [
    "DATABASE_URI",
    "ACCESS_TOKEN_SECRET",
    "REFRESH_TOKEN_SECRET",
    "JWT_PORTAL_SECRET",
    "CLIENT_URL",
    "REDIS_URL",
    "SENTRY_DSN",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_S3_BUCKET_NAME",
    "BULL_BOARD_USER",
    "BULL_BOARD_PASS",
    "RESEND_API_KEY",
    "VAPID_PUBLIC_KEY",
    "VAPID_PRIVATE_KEY",
    "VAPID_SUBJECT",
  ];

  const missing = requiredEnvVars.filter((key) => !targetEnv[key]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `CRITICAL ERROR: Faltan variables de entorno obligatorias en ${appEnv}: ${missing.join(", ")}`,
    );
  }

  const vapidSubject = targetEnv.VAPID_SUBJECT!.trim();
  if (
    !vapidSubject.startsWith("mailto:") &&
    !vapidSubject.startsWith("https://")
  ) {
    throw new Error(
      `CRITICAL ERROR: VAPID_SUBJECT inválido en ${appEnv}. Debe comenzar con 'mailto:' o 'https://'.`,
    );
  }

  const bullUser = targetEnv.BULL_BOARD_USER!.trim();
  const bullPass = targetEnv.BULL_BOARD_PASS!.trim();

  if (bullUser === "admin" || bullPass === "admin" || bullPass.length < 12) {
    throw new Error(
      `CRITICAL ERROR: Credenciales inseguras para BullMQ Dashboard en ${appEnv}. BULL_BOARD_USER y BULL_BOARD_PASS no pueden ser 'admin' y la contraseña debe tener al menos 12 caracteres.`,
    );
  }
}

// Ejecutar Sanity Check Fail-Closed al arranque
validateDeployedEnv();

const env = {
  get NODE_ENV(): string {
    return process.env.NODE_ENV || "development";
  },
  get APP_ENV(): AppEnv {
    return resolveAppEnv();
  },
  get isLocal(): boolean {
    return this.APP_ENV === "local" && this.NODE_ENV !== "production";
  },
  get isStaging(): boolean {
    return this.APP_ENV === "staging";
  },
  get isProduction(): boolean {
    return this.APP_ENV === "production";
  },
  get isDeployed(): boolean {
    return this.isStaging || this.isProduction;
  },
  get isTest(): boolean {
    return this.NODE_ENV === "test";
  },

  get PORT(): string | number {
    return process.env.PORT || 3500;
  },
  get LOG_LEVEL(): string {
    return process.env.LOG_LEVEL || (this.isProduction ? "info" : "debug");
  },
  get DATABASE_URI(): string {
    return process.env.DATABASE_URI as string;
  },

  // JWT Secrets
  get ACCESS_TOKEN_SECRET(): string {
    return process.env.ACCESS_TOKEN_SECRET || "";
  },
  get REFRESH_TOKEN_SECRET(): string {
    return process.env.REFRESH_TOKEN_SECRET || "";
  },
  get JWT_PORTAL_SECRET(): string {
    if (this.isDeployed) {
      return process.env.JWT_PORTAL_SECRET || "";
    }
    return process.env.JWT_PORTAL_SECRET || "zuriapp_pwa_secret_local_dev";
  },

  // URLs
  get CLIENT_URL(): string {
    if (this.isDeployed) {
      return (process.env.CLIENT_URL || "").trim().replace(/\/$/, "");
    }
    return (process.env.CLIENT_URL || "http://localhost:5173").trim().replace(/\/$/, "");
  },
  get BACKEND_URL(): string | undefined {
    return process.env.BACKEND_URL?.trim().replace(/\/$/, "") || undefined;
  },
  get API_URL(): string {
    return (
      process.env.API_URL ||
      process.env.BACKEND_URL ||
      `http://localhost:${this.PORT}`
    )
      .trim()
      .replace(/\/$/, "");
  },

  // Feature flags de aislamiento de entorno y sesión
  get ALLOW_DEV_MOCKS(): boolean {
    return process.env.ALLOW_DEV_MOCKS === "true" && !this.isProduction;
  },
  get ALLOW_REAL_EXTERNAL_APIS(): boolean {
    return this.isLocal && process.env.ALLOW_REAL_EXTERNAL_APIS === "true";
  },
  get DISABLE_CONCURRENT_SESSION(): boolean {
    return process.env.DISABLE_CONCURRENT_SESSION === "true";
  },

  // Puppeteer / Generación PDF
  get PUPPETEER_EXECUTABLE_PATH(): string | undefined {
    return process.env.PUPPETEER_EXECUTABLE_PATH?.trim() || undefined;
  },

  // WhatsApp Business Cloud API (Meta)
  get WHATSAPP_TOKEN(): string | undefined {
    return (
      process.env.WHATSAPP_TOKEN?.trim().replace(/^["']|["']$/g, "") ||
      undefined
    );
  },
  get WHATSAPP_PHONE_ID(): string | undefined {
    return (
      process.env.WHATSAPP_PHONE_ID?.trim().replace(/^["']|["']$/g, "") ||
      undefined
    );
  },
  get WHATSAPP_VERSION(): string {
    return (process.env.WHATSAPP_VERSION || "v18.0").trim();
  },
  get WHATSAPP_OTP_TEMPLATE_NAME(): string | undefined {
    return process.env.WHATSAPP_OTP_TEMPLATE_NAME?.trim() || undefined;
  },
  get WHATSAPP_TEMPLATE_LANG(): string {
    return process.env.WHATSAPP_TEMPLATE_LANG?.trim() || "es";
  },

  // AWS S3
  get AWS_REGION(): string {
    return process.env.AWS_REGION || "sa-east-1";
  },
  get AWS_ACCESS_KEY_ID(): string {
    return process.env.AWS_ACCESS_KEY_ID || "";
  },
  get AWS_SECRET_ACCESS_KEY(): string {
    return process.env.AWS_SECRET_ACCESS_KEY || "";
  },
  get AWS_ENDPOINT(): string | undefined {
    return process.env.AWS_ENDPOINT;
  },
  get AWS_S3_BUCKET_NAME(): string {
    return process.env.AWS_S3_BUCKET_NAME || "zuriapp-reportes";
  },

  // Redis
  get REDIS_URL(): string {
    return process.env.REDIS_URL || "redis://localhost:6379";
  },

  // Resend / Email
  get RESEND_API_KEY(): string | undefined {
    return process.env.RESEND_API_KEY;
  },
  get SMTP_FROM(): string {
    return process.env.SMTP_FROM || '"Soporte ZuriApp" <onboarding@resend.dev>';
  },

  // Sentry
  get SENTRY_DSN(): string | undefined {
    return process.env.SENTRY_DSN;
  },

  // BullMQ Dashboard Auth
  get BULL_BOARD_USER(): string {
    return process.env.BULL_BOARD_USER || (this.isDeployed ? "" : "admin");
  },
  get BULL_BOARD_PASS(): string {
    return process.env.BULL_BOARD_PASS || (this.isDeployed ? "" : "admin");
  },

  // Web Push (VAPID)
  get VAPID_PUBLIC_KEY(): string {
    return process.env.VAPID_PUBLIC_KEY?.trim() || "";
  },
  get VAPID_PRIVATE_KEY(): string {
    return process.env.VAPID_PRIVATE_KEY?.trim() || "";
  },
  get VAPID_SUBJECT(): string {
    if (this.isDeployed) {
      return process.env.VAPID_SUBJECT?.trim() || "";
    }
    return process.env.VAPID_SUBJECT?.trim() || "mailto:soporte@zuriapp.cl";
  },
};

export default env;

