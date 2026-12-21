import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import app from "../app";
import { connect, closeDatabase, clearDatabase } from "./db-helper";
import Staff from "../models/staff.model";
import Role from "../models/role.model";
import Position from "../models/position.model";
import { validateDeployedEnv } from "../config/env.config";

describe("Portal Web Push Routes & Env Security - Integration", () => {
  const originalEnv = { ...process.env };
  const PORTAL_SECRET = "test_portal_jwt_secret_123456";
  const ALLOWED_ORIGIN = "https://stage.zuriapp.cl";

  let roleId: mongoose.Types.ObjectId;
  let positionId: mongoose.Types.ObjectId;
  let staffAId: string;
  let staffBId: string;
  let cookieA: string;

  const signPortalCookie = (staffId: string, secret = PORTAL_SECRET) => {
    const token = jwt.sign({ staffId }, secret, { expiresIn: "1h" });
    return `zuriapp_pwa_session=${token}`;
  };

  beforeAll(async () => {
    await connect();
  }, 30000);

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    process.env = { ...originalEnv };
    process.env.APP_ENV = "local";
    process.env.NODE_ENV = "test";
    process.env.JWT_PORTAL_SECRET = PORTAL_SECRET;
    process.env.VAPID_PUBLIC_KEY = "BPublicKeyForTests1234567890";
    process.env.VAPID_PRIVATE_KEY = "PrivateKeyForTests1234567890";
    process.env.VAPID_SUBJECT = "mailto:soporte@zuriapp.cl";
    process.env.CLIENT_URL = ALLOWED_ORIGIN;

    const role = await Role.create({
      name: "Funcionario",
      code: "STAFF",
      level: 10,
      permissions: [],
      hasSystemAccess: false,
    });
    const position = await Position.create({
      name: "TENS",
      position_code: "TENS",
      estamento: "TECNICO",
      isActive: true,
    });
    roleId = role._id as mongoose.Types.ObjectId;
    positionId = position._id as mongoose.Types.ObjectId;

    const staffA = await Staff.create({
      rut: "12.345.678-9",
      firstName: "Maria",
      lastName: "Gonzalez",
      birthDate: new Date("1992-03-15"),
      address: "Calle 1",
      phone: "+56911111111",
      email: "maria@hospital.cl",
      city: "Santiago",
      contractType: "HONORARIO",
      isActive: true,
      isDeleted: false,
      roleId,
      positionId,
    });

    const staffB = await Staff.create({
      rut: "98.765.432-1",
      firstName: "Pedro",
      lastName: "Soto",
      birthDate: new Date("1988-08-20"),
      address: "Calle 2",
      phone: "+56922222222",
      email: "pedro@hospital.cl",
      city: "Santiago",
      contractType: "HONORARIO",
      isActive: true,
      isDeleted: false,
      roleId,
      positionId,
    });

    staffAId = staffA._id.toString();
    staffBId = staffB._id.toString();
    cookieA = signPortalCookie(staffAId);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("GET /api/pwa/push/vapid-public-key", () => {
    it("rechaza con 401 si no hay cookie de sesión PWA", async () => {
      const res = await request(app).get("/api/pwa/push/vapid-public-key");
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it("retorna { success: true, data: { publicKey } } para funcionario autenticado", async () => {
      const res = await request(app)
        .get("/api/pwa/push/vapid-public-key")
        .set("Cookie", cookieA);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        data: { publicKey: "BPublicKeyForTests1234567890" },
      });
    });
  });

  describe("POST /api/pwa/push/subscribe y /unsubscribe (Anti-IDOR, deduplicación, tope 5 y select: false)", () => {
    it("aplica Anti-IDOR ignorando staffId ajeno en body y oculta pushSubscriptions por defecto (select: false)", async () => {
      const endpoint = "https://fcm.googleapis.com/fcm/send/anti-idor-token";
      const res = await request(app)
        .post("/api/pwa/push/subscribe")
        .set("Cookie", cookieA)
        .send({
          staffId: staffBId,
          userId: staffBId,
          endpoint,
          keys: { p256dh: "p256dh-key-a", auth: "auth-key-a" },
        });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: "Suscripción registrada",
      });

      // select: false por defecto en queries sin +pushSubscriptions
      const defaultStaffA = await Staff.findById(staffAId).lean();
      expect(defaultStaffA).toBeTruthy();
      expect(defaultStaffA?.pushSubscriptions).toBeUndefined();

      // Con +pushSubscriptions sí se recupera en staffA
      const withSubsA = await Staff.findById(staffAId)
        .select("+pushSubscriptions")
        .lean();
      expect(withSubsA?.pushSubscriptions).toHaveLength(1);
      expect(withSubsA?.pushSubscriptions?.[0]?.endpoint).toBe(endpoint);

      // staffB NO fue modificado (Anti-IDOR)
      const withSubsB = await Staff.findById(staffBId)
        .select("+pushSubscriptions")
        .lean();
      expect(withSubsB?.pushSubscriptions ?? []).toHaveLength(0);
    });

    it("deduplica por endpoint y aplica tope máximo de 5 suscripciones ($slice: -5)", async () => {
      const dupEndpoint = "https://fcm.googleapis.com/fcm/send/sub-1";

      // Suscribir mismo endpoint dos veces con distintas keys
      await request(app)
        .post("/api/pwa/push/subscribe")
        .set("Cookie", cookieA)
        .send({
          endpoint: dupEndpoint,
          keys: { p256dh: "old-p256dh", auth: "old-auth" },
        })
        .expect(200);

      await request(app)
        .post("/api/pwa/push/subscribe")
        .set("Cookie", cookieA)
        .send({
          endpoint: dupEndpoint,
          keys: { p256dh: "new-p256dh", auth: "new-auth" },
        })
        .expect(200);

      let staffDoc = await Staff.findById(staffAId)
        .select("+pushSubscriptions")
        .lean();
      expect(staffDoc?.pushSubscriptions).toHaveLength(1);
      expect(staffDoc?.pushSubscriptions?.[0]?.keys).toEqual({
        p256dh: "new-p256dh",
        auth: "new-auth",
      });

      // Agregar 5 endpoints nuevos adicionales (total intentos = 6 distintos) -> tope 5
      for (let i = 2; i <= 6; i += 1) {
        await request(app)
          .post("/api/pwa/push/subscribe")
          .set("Cookie", cookieA)
          .send({
            endpoint: `https://fcm.googleapis.com/fcm/send/sub-${i}`,
            keys: { p256dh: `p256dh-${i}`, auth: `auth-${i}` },
          })
          .expect(200);
      }

      staffDoc = await Staff.findById(staffAId)
        .select("+pushSubscriptions")
        .lean();
      expect(staffDoc?.pushSubscriptions).toHaveLength(5);
      expect(staffDoc?.pushSubscriptions?.map((s) => s.endpoint)).toEqual([
        "https://fcm.googleapis.com/fcm/send/sub-2",
        "https://fcm.googleapis.com/fcm/send/sub-3",
        "https://fcm.googleapis.com/fcm/send/sub-4",
        "https://fcm.googleapis.com/fcm/send/sub-5",
        "https://fcm.googleapis.com/fcm/send/sub-6",
      ]);

      // Unsubscribe elimina únicamente el endpoint indicado en staffA
      const unsubRes = await request(app)
        .post("/api/pwa/push/unsubscribe")
        .set("Cookie", cookieA)
        .send({
          staffId: staffBId,
          endpoint: "https://fcm.googleapis.com/fcm/send/sub-4",
        });

      expect(unsubRes.status).toBe(200);
      expect(unsubRes.body).toEqual({
        success: true,
        message: "Suscripción eliminada",
      });

      staffDoc = await Staff.findById(staffAId)
        .select("+pushSubscriptions")
        .lean();
      expect(staffDoc?.pushSubscriptions).toHaveLength(4);
      expect(
        staffDoc?.pushSubscriptions?.some(
          (s) => s.endpoint === "https://fcm.googleapis.com/fcm/send/sub-4",
        ),
      ).toBe(false);
    });
  });

  describe("Protección SSRF allowlist y CSRF cuando isDeployed=true", () => {
    beforeEach(() => {
      process.env.APP_ENV = "staging";
      process.env.NODE_ENV = "production";
      process.env.CLIENT_URL = ALLOWED_ORIGIN;
      process.env.JWT_PORTAL_SECRET = PORTAL_SECRET;
    });

    it("rechaza endpoints SSRF (169.254.169.254, localhost, 127.0.0.1, http y dominios fuera de allowlist) sin persistir", async () => {
      const blockedEndpoints = [
        "https://169.254.169.254/latest/meta-data/",
        "https://localhost/push/123",
        "https://127.0.0.1/push/123",
        "http://fcm.googleapis.com/fcm/send/insecure",
        "https://evil.example.com/push/abc",
        "https://fcm.googleapis.com.evil.com/fcm/send/spoof",
      ];

      for (const endpoint of blockedEndpoints) {
        const res = await request(app)
          .post("/api/pwa/push/subscribe")
          .set("Cookie", cookieA)
          .set("Origin", ALLOWED_ORIGIN)
          .send({
            endpoint,
            keys: { p256dh: "p256dh-val", auth: "auth-val" },
          });

        expect(res.status, `Endpoint debía ser rechazado: ${endpoint}`).toBe(400);
        expect(res.body.success).toBe(false);
      }

      const staffDoc = await Staff.findById(staffAId)
        .select("+pushSubscriptions")
        .lean();
      expect(staffDoc?.pushSubscriptions ?? []).toHaveLength(0);
    });

    it("acepta endpoints HTTPS de la allowlist estricta en isDeployed=true", async () => {
      const allowedEndpoints = [
        "https://fcm.googleapis.com/fcm/send/valid-fcm",
        "https://updates.push.services.mozilla.com/wpush/v2/valid-moz",
        "https://wns2-bl2p.notify.windows.com/w/?token=valid-win",
        "https://web.push.apple.com/QValidAppleToken",
      ];

      for (const endpoint of allowedEndpoints) {
        const res = await request(app)
          .post("/api/pwa/push/subscribe")
          .set("Cookie", cookieA)
          .set("Origin", ALLOWED_ORIGIN)
          .send({
            endpoint,
            keys: { p256dh: "p256dh-ok", auth: "auth-ok" },
          });

        expect(res.status, `Endpoint debía ser aceptado: ${endpoint}`).toBe(200);
        expect(res.body.success).toBe(true);
      }

      const staffDoc = await Staff.findById(staffAId)
        .select("+pushSubscriptions")
        .lean();
      expect(staffDoc?.pushSubscriptions).toHaveLength(4);
    });

    it("verifyCsrfOrigin rechaza mutaciones con Origin inválido o Referer inválido sin tocar la BD", async () => {
      // Origin no autorizado
      const resBadOrigin = await request(app)
        .post("/api/pwa/push/subscribe")
        .set("Cookie", cookieA)
        .set("Origin", "https://evil.attacker.com")
        .send({
          endpoint: "https://fcm.googleapis.com/fcm/send/csrf-test",
          keys: { p256dh: "p256dh-csrf", auth: "auth-csrf" },
        });
      expect(resBadOrigin.status).toBe(403);

      // Sin Origin y con Referer no autorizado -> llega directamente a verifyCsrfOrigin
      const resBadReferer = await request(app)
        .post("/api/pwa/push/subscribe")
        .set("Cookie", cookieA)
        .set("Referer", "https://evil.attacker.com/phish")
        .send({
          endpoint: "https://fcm.googleapis.com/fcm/send/csrf-referer",
          keys: { p256dh: "p256dh-csrf", auth: "auth-csrf" },
        });
      expect(resBadReferer.status).toBe(403);
      expect(resBadReferer.body).toEqual({
        success: false,
        message: "Origen no permitido (protección CSRF)",
      });

      const staffDoc = await Staff.findById(staffAId)
        .select("+pushSubscriptions")
        .lean();
      expect(staffDoc?.pushSubscriptions ?? []).toHaveLength(0);
    });
  });

  describe("validateDeployedEnv — Fail-Closed VAPID", () => {
    const validDeployedEnv: NodeJS.ProcessEnv = {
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
      VAPID_PUBLIC_KEY: "BValidPublicKey123456",
      VAPID_PRIVATE_KEY: "ValidPrivateKey123456",
      VAPID_SUBJECT: "mailto:soporte@zuriapp.cl",
    };

    it("acepta configuración válida con VAPID_SUBJECT mailto: o https:", () => {
      expect(() => validateDeployedEnv(validDeployedEnv)).not.toThrow();
      expect(() =>
        validateDeployedEnv({
          ...validDeployedEnv,
          VAPID_SUBJECT: "https://zuriapp.cl",
        }),
      ).not.toThrow();
    });

    it("falla cerrado si falta alguna variable VAPID_* en staging o production", () => {
      expect(() =>
        validateDeployedEnv({ ...validDeployedEnv, VAPID_PUBLIC_KEY: "" }),
      ).toThrow(/VAPID_PUBLIC_KEY/);

      expect(() =>
        validateDeployedEnv({ ...validDeployedEnv, VAPID_PRIVATE_KEY: "" }),
      ).toThrow(/VAPID_PRIVATE_KEY/);

      expect(() =>
        validateDeployedEnv({ ...validDeployedEnv, VAPID_SUBJECT: "" }),
      ).toThrow(/VAPID_SUBJECT/);
    });

    it("falla cerrado si VAPID_SUBJECT no comienza con mailto: o https:", () => {
      expect(() =>
        validateDeployedEnv({
          ...validDeployedEnv,
          VAPID_SUBJECT: "http://zuriapp.cl",
        }),
      ).toThrow(/VAPID_SUBJECT/);

      expect(() =>
        validateDeployedEnv({
          ...validDeployedEnv,
          VAPID_SUBJECT: "soporte@zuriapp.cl",
        }),
      ).toThrow(/VAPID_SUBJECT/);
    });
  });
});
