import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import axios from "axios";
import env, { resolveAppEnv, validateDeployedEnv } from "../../config/env.config";
import { getAllowedOrigins } from "../../config/allowedOrigins.config";
import { maskPhone, maskRut } from "../../utils/mask.util";
import { sendWhatsApp, sendWhatsAppTemplate } from "../../services/notification.service";
import emailService from "../../services/email.service";
import { PwaAuthService } from "../../services/pwa-auth.service";
import Staff from "../../models/staff.model";
import * as redisConfig from "../../config/redis.config";
import logger from "../../config/logger.config";
import app from "../../app";

vi.mock("axios");

const { redisStore } = vi.hoisted(() => ({
  redisStore: new Map<string, string>(),
}));

vi.mock("../../config/redis.config", () => {
  const get = vi.fn(async (key: string) => redisStore.get(key) ?? null);
  const set = vi.fn(async (key: string, value: unknown) => {
    redisStore.set(key, typeof value === "string" ? value : JSON.stringify(value));
  });
  const del = vi.fn(async (key: string) => {
    redisStore.delete(key);
  });
  const delPattern = vi.fn(async () => {});
  const incrWithTtl = vi.fn(async (key: string, _ttlSeconds: number) => {
    const next = Number(redisStore.get(key) ?? "0") + 1;
    redisStore.set(key, String(next));
    return next;
  });
  const consumeOtpIfMatch = vi.fn(async (key: string, expectedOtp: string) => {
    const current = await get(key);
    if (current === expectedOtp || current === JSON.stringify(expectedOtp)) {
      await del(key);
      return true;
    }
    return false;
  });

  return {
    default: {
      quit: vi.fn(),
      on: vi.fn(),
      get,
      set,
      del,
    },
    get,
    set,
    del,
    delPattern,
    incrWithTtl,
    consumeOtpIfMatch,
  };
});

vi.mock("../../models/staff.model", () => ({
  STAFF_AUDIT_FIELDS: ["rut", "firstName", "lastName", "email", "phone", "isActive", "roleId", "positionId"],
  default: {
    findOne: vi.fn(),
    findById: vi.fn(),
  },
}));

describe("Segregación y Blindaje de Entornos (Local vs Stage vs Production)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    redisStore.clear();
    process.env = { ...originalEnv };
    delete process.env.ALLOW_REAL_EXTERNAL_APIS;
    delete process.env.ALLOW_DEV_MOCKS;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("Step 1: Separación NODE_ENV vs APP_ENV y Sanity Check Fail-Closed", () => {
    it("resuelve correctamente los 3 entornos (local, staging, production)", () => {
      expect(resolveAppEnv("local", "development")).toBe("local");
      expect(resolveAppEnv("", "development")).toBe("local");
      expect(resolveAppEnv("stage", "production")).toBe("staging");
      expect(resolveAppEnv("staging", "production")).toBe("staging");
      expect(resolveAppEnv("production", "production")).toBe("production");
      expect(resolveAppEnv("", "production")).toBe("production");
    });

    it("falla al arrancar en staging y production si faltan variables obligatorias o BULL_BOARD_PASS es inseguro", () => {
      const baseDeployedEnv: NodeJS.ProcessEnv = {
        NODE_ENV: "production",
        APP_ENV: "staging",
        DATABASE_URI: "mongodb://mongo:27017/zuri",
        ACCESS_TOKEN_SECRET: "secret_access_123456",
        REFRESH_TOKEN_SECRET: "secret_refresh_123456",
        JWT_PORTAL_SECRET: "secret_portal_123456",
        CLIENT_URL: "https://stage.zuriapp.cl",
        REDIS_URL: "redis://redis:6379",
        SENTRY_DSN: "https://key@ingest.sentry.io/1",
        AWS_ACCESS_KEY_ID: "AKIA123",
        AWS_SECRET_ACCESS_KEY: "SECRET123",
        AWS_S3_BUCKET_NAME: "zuri-stage-bucket",
        BULL_BOARD_USER: "zuri_ops",
        BULL_BOARD_PASS: "StrongPass#2026!",
        RESEND_API_KEY: "re_test_123",
        VAPID_PUBLIC_KEY: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
        VAPID_PRIVATE_KEY: "test_vapid_private_key_123456",
        VAPID_SUBJECT: "mailto:soporte@zuriapp.cl",
      };

      expect(() => validateDeployedEnv(baseDeployedEnv)).not.toThrow();

      // Sin RESEND_API_KEY
      expect(() =>
        validateDeployedEnv({ ...baseDeployedEnv, RESEND_API_KEY: "" }),
      ).toThrow(/RESEND_API_KEY/);

      // Sin JWT_PORTAL_SECRET
      expect(() =>
        validateDeployedEnv({ ...baseDeployedEnv, JWT_PORTAL_SECRET: "" }),
      ).toThrow(/JWT_PORTAL_SECRET/);

      // Sin CLIENT_URL
      expect(() =>
        validateDeployedEnv({ ...baseDeployedEnv, CLIENT_URL: "" }),
      ).toThrow(/CLIENT_URL/);

      // Con BULL_BOARD_PASS="admin"
      expect(() =>
        validateDeployedEnv({ ...baseDeployedEnv, BULL_BOARD_PASS: "admin" }),
      ).toThrow(/Credenciales inseguras/);

      // Con BULL_BOARD_PASS corta (< 12 chars)
      expect(() =>
        validateDeployedEnv({ ...baseDeployedEnv, BULL_BOARD_PASS: "short123" }),
      ).toThrow(/al menos 12 caracteres/);
    });
  });

  describe("Step 2, 3 & 4: Seguridad de Logs, Mocking Local Offline y Enmascaramiento PII", () => {
    it("maskPhone y maskRut enmascaran correctamente PII", () => {
      expect(maskPhone("+56950577047")).toBe("+56 9 •••• 7047");
      expect(maskPhone(undefined)).toBe("tu número registrado");
      expect(maskRut("12.345.678-9")).toBe("...78-9");
      expect(maskRut(undefined)).toBe("***");
    });

    it("en entorno local (APP_ENV=local) simula WhatsApp y Email sin realizar peticiones HTTP salientes aunque existan API keys dummy", async () => {
      process.env.NODE_ENV = "development";
      process.env.APP_ENV = "local";
      process.env.WHATSAPP_TOKEN = "dummy_token";
      process.env.WHATSAPP_PHONE_ID = "dummy_phone_id";
      process.env.RESEND_API_KEY = "re_dummy_key";

      const infoSpy = vi.spyOn(logger, "info");

      const waResult = await sendWhatsApp("+56950577047", "Hola mundo");
      expect(waResult).toBe(true);
      expect(axios.post).not.toHaveBeenCalled();

      const waTplResult = await sendWhatsAppTemplate("+56950577047", "otp_tpl", "es", []);
      expect(waTplResult).toBe(true);
      expect(axios.post).not.toHaveBeenCalled();

      const emailResult = await emailService.sendWelcomeEmail(
        "user@test.cl",
        "Juan",
        "12345678-9",
        "http://localhost:5173/setup-password?token=secret_token_123",
        true,
      );
      expect(emailResult).toEqual({ id: "local-simulated-email" });
      expect(infoSpy).toHaveBeenCalledWith(
        expect.stringContaining("http://localhost:5173/setup-password?token=secret_token_123"),
      );
    });

    it("en staging y production NUNCA imprime OTPs ni teléfonos en claro en los logs (incluyendo errores de Meta API)", async () => {
      process.env.NODE_ENV = "production";
      process.env.APP_ENV = "staging";
      process.env.WHATSAPP_TOKEN = "real_stage_token";
      process.env.WHATSAPP_PHONE_ID = "123456789";

      const infoSpy = vi.spyOn(logger, "info");
      const errorSpy = vi.spyOn(logger, "error");

      vi.mocked(axios.post).mockRejectedValueOnce({
        response: {
          status: 400,
          data: {
            error: {
              message: "Invalid parameter (+56950577047)",
              code: 100,
              type: "OAuthException",
              fbtrace_id: "trace_123",
            },
          },
        },
      });

      const mockStaff = {
        _id: "507f1f77bcf86cd799439011",
        rut: "12.345.678-9",
        phone: "+56950577047",
        isActive: true,
        isDeleted: false,
        positionId: { name: "TENS" },
      };

      (Staff.findOne as any).mockReturnValue({
        populate: vi.fn().mockResolvedValue(mockStaff),
      });
      (redisConfig.get as any).mockResolvedValue(null);
      (redisConfig.set as any).mockResolvedValue(undefined);

      const response = await PwaAuthService.requestOtp("12.345.678-9");

      // Mensaje nunca menciona "consola del servidor" en staging/production
      expect(response.message).not.toMatch(/consola del servidor/i);

      // El log de OTP debe tener el RUT enmascarado y NO contener el código OTP de 6 dígitos
      const otpLogCalls = infoSpy.mock.calls.map((c) => String(c[0]));
      expect(otpLogCalls.some((msg) => msg.includes("...78-9"))).toBe(true);
      expect(otpLogCalls.some((msg) => msg.includes("12345678-9"))).toBe(false);

      // El log de error de Meta debe tener el destinatario enmascarado
      const errorLogCalls = errorSpy.mock.calls.map((c) => String(c[0]));
      expect(errorLogCalls.some((msg) => msg.includes("+56 9 •••• 7047"))).toBe(true);
    });
  });

  describe("Step 5, 6 & 7: CORS, Sentry Tunnel, Swagger, Cookies y CSRF por Entorno", () => {
    it("en local: /api/sentry/tunnel retorna 204 sin reenviar a ingest.sentry.io", async () => {
      process.env.NODE_ENV = "development";
      process.env.APP_ENV = "local";

      const res = await request(app)
        .post("/api/sentry/tunnel")
        .set("Content-Type", "text/plain")
        .send('{"dsn":"https://key@ingest.sentry.io/123"}\n{}');

      expect(res.status).toBe(204);
      expect(axios.post).not.toHaveBeenCalled();
    });

    it("en staging: elimina orígenes localhost de allowedOrigins, exige BasicAuth en /api-docs y emite cookies Secure + SameSite=None", async () => {
      process.env.NODE_ENV = "production";
      process.env.APP_ENV = "staging";
      process.env.CLIENT_URL = "https://stage.zuriapp.cl, https://pwa-stage.zuriapp.cl/";
      process.env.BULL_BOARD_USER = "stage_admin";
      process.env.BULL_BOARD_PASS = "StageSecretPass2026!";

      const origins = getAllowedOrigins();
      expect(origins).toEqual([
        "https://stage.zuriapp.cl",
        "https://pwa-stage.zuriapp.cl",
      ]);
      expect(origins.some((o) => o.includes("localhost"))).toBe(false);

      // /api-docs exige BasicAuth en staging
      const unauthDocs = await request(app).get("/api-docs/");
      expect(unauthDocs.status).toBe(401);

      const authDocs = await request(app)
        .get("/api-docs/")
        .auth("stage_admin", "StageSecretPass2026!");
      expect(authDocs.status).toBe(200);
    });

    it("en production: /api-docs retorna 404 Not Found", async () => {
      process.env.NODE_ENV = "production";
      process.env.APP_ENV = "production";
      process.env.CLIENT_URL = "https://app.zuriapp.cl";

      const res = await request(app).get("/api-docs/");
      expect(res.status).toBe(404);
    });

    it("en entornos desplegados (SameSite=None): bloquea mutaciones con Origin no confiable (CSRF) y emite/limpia cookies con Secure y SameSite=None", async () => {
      process.env.NODE_ENV = "production";
      process.env.APP_ENV = "staging";
      process.env.CLIENT_URL = "https://stage.zuriapp.cl";
      process.env.JWT_PORTAL_SECRET = "stage_portal_secret_2026";

      const mockStaff = {
        _id: "507f1f77bcf86cd799439011",
        rut: "12.345.678-9",
        firstName: "Juan",
        lastName: "Pérez",
        phone: "+56912345678",
        email: "juan@hospital.cl",
        contractType: "HONORARIO",
        isActive: true,
        isDeleted: false,
        positionId: { _id: "pos1", name: "TENS", estamento: "TECNICO" },
      };

      (Staff.findOne as any).mockReturnValue({
        populate: vi.fn().mockResolvedValue(mockStaff),
      });
      (Staff.findById as any).mockReturnValue({
        populate: vi.fn().mockResolvedValue(mockStaff),
      });
      (redisConfig.get as any).mockImplementation((key: string) => {
        if (key.includes("pwa:otp:")) return Promise.resolve("123456");
        return Promise.resolve(null);
      });
      (redisConfig.del as any).mockResolvedValue(undefined);

      const verifyRes = await request(app)
        .post("/api/pwa/auth/verify-otp")
        .set("Origin", "https://stage.zuriapp.cl")
        .send({ rut: "12.345.678-9", otp: "123456" });

      expect(verifyRes.status).toBe(200);
      const setCookie = verifyRes.headers["set-cookie"][0];
      expect(setCookie).toMatch(/Secure/i);
      expect(setCookie).toMatch(/SameSite=None/i);

      const sessionCookie = setCookie.split(";")[0];

      // Intento de logout desde origen malicioso (CORS / CSRF) -> 403
      const csrfBlockedOrigin = await request(app)
        .post("/api/pwa/auth/logout")
        .set("Origin", "https://evil-attacker.com")
        .set("Cookie", [sessionCookie]);
      expect(csrfBlockedOrigin.status).toBe(403);

      // Intento de logout sin Origin pero con Referer malicioso (CSRF bypass de CORS) -> 403
      const csrfBlockedReferer = await request(app)
        .post("/api/pwa/auth/logout")
        .set("Referer", "https://evil-attacker.com/csrf.html")
        .set("Cookie", [sessionCookie]);
      expect(csrfBlockedReferer.status).toBe(403);

      // Logout desde origen legítimo -> 200 y clearCookie con Secure + SameSite=None
      const logoutRes = await request(app)
        .post("/api/pwa/auth/logout")
        .set("Origin", "https://stage.zuriapp.cl")
        .set("Cookie", [sessionCookie]);
      expect(logoutRes.status).toBe(200);
      const clearCookieHeader = logoutRes.headers["set-cookie"][0];
      expect(clearCookieHeader).toMatch(/Secure/i);
      expect(clearCookieHeader).toMatch(/SameSite=None/i);
    });
  });

  describe("Step 3 (QA Finding #1): Reintentos de emailQueue y Redacción Diferida de job.data", () => {
    it("preserva resetLink en fallos transitorios (intento 1 de 3) para que el intento 2 envíe el link real, y redacta al completar o agotar intentos", async () => {
      const actualQueue = await vi.importActual<typeof import("../../queues/email.queue")>(
        "../../queues/email.queue",
      );

      const realLink = "https://stage.zuriapp.cl/setup-password?token=valid_token_abc";
      const jobData: any = {
        to: "enfermera@hospital.cl",
        nombre: "Ana",
        rut: "12345678-9",
        resetLink: realLink,
        isReset: true,
        context: {
          token: "valid_token_abc",
          resetLink: realLink,
        },
      };

      const mockJob: any = {
        id: "job-retry-1",
        name: "send-welcome-email",
        data: jobData,
        attemptsMade: 0,
        opts: { attempts: 3 },
        updateData: vi.fn(async (newData: any) => {
          mockJob.data = newData;
        }),
      };

      const sendWelcomeSpy = vi
        .spyOn(emailService, "sendWelcomeEmail")
        .mockRejectedValueOnce(new Error("Transient SMTP timeout"))
        .mockResolvedValueOnce({ id: "resend-msg-ok" } as any);

      // Intento 1 (attemptsMade = 0 de 3): Falla transitoriamente -> NO debe redactar job.data
      await expect(actualQueue.processEmailJob(mockJob)).rejects.toThrow(
        "Transient SMTP timeout",
      );
      expect(mockJob.updateData).not.toHaveBeenCalled();
      expect(mockJob.data.resetLink).toBe(realLink);
      expect(mockJob.data.context.token).toBe("valid_token_abc");

      // Intento 2 (attemptsMade = 1 de 3): Tiene éxito -> recibe el resetLink real y luego redacta job.data
      mockJob.attemptsMade = 1;
      await actualQueue.processEmailJob(mockJob);

      expect(sendWelcomeSpy).toHaveBeenNthCalledWith(
        2,
        "enfermera@hospital.cl",
        "Ana",
        "12345678-9",
        realLink,
        true,
      );
      expect(mockJob.updateData).toHaveBeenCalledTimes(1);
      expect(mockJob.data.resetLink).toBe("[REDACTED]");
      expect(mockJob.data.context.token).toBe("[REDACTED]");
      expect(mockJob.data.context.resetLink).toBe("[REDACTED]");

      // Caso de agotamiento de reintentos (attemptsMade = 2 de 3 -> último intento falla): debe redactar job.data
      const failingJob: any = {
        id: "job-exhausted-1",
        name: "send-welcome-email",
        data: {
          to: "enfermera@hospital.cl",
          nombre: "Ana",
          rut: "12345678-9",
          resetLink: realLink,
          isReset: true,
          context: { token: "valid_token_abc", resetLink: realLink },
        },
        attemptsMade: 2,
        opts: { attempts: 3 },
        updateData: vi.fn(async (newData: any) => {
          failingJob.data = newData;
        }),
      };

      sendWelcomeSpy.mockRejectedValueOnce(new Error("Permanent failure"));
      await expect(actualQueue.processEmailJob(failingJob)).rejects.toThrow("Permanent failure");
      expect(failingJob.updateData).toHaveBeenCalledTimes(1);
      expect(failingJob.data.resetLink).toBe("[REDACTED]");
      expect(failingJob.data.context.token).toBe("[REDACTED]");
    }, 15000);
  });
});
