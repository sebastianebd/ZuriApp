import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import app from "../../app";
import { connect, closeDatabase, clearDatabase } from "../db-helper";
import Staff from "../../models/staff.model";
import Account from "../../models/account.model";
import Role from "../../models/role.model";
import Position from "../../models/position.model";
import Service from "../../models/service.model";
import Period from "../../models/period.model";
import ReplacementOffer from "../../models/replacement-offer.model";
import Replacement from "../../models/replacement.model";
import Alert from "../../models/alert.model";
import ReplacementOfferService from "../../services/replacement-offer.service";
import { PORTAL_JWT_SECRET } from "../../services/pwa-auth.service";

// Avoid noisy Redis/Socket/Dashboard side effects in real Mongo transaction tests
vi.mock("../../services/socket.service", () => ({
  default: {
    emitTurnUpdate: vi.fn(),
    emitHistoryUpdate: vi.fn(),
    emitDashboardInvalidated: vi.fn(),
    emitAlertNew: vi.fn(),
    emitAlertAcknowledged: vi.fn(),
    emitAlertResolved: vi.fn(),
    emitOfferCreated: vi.fn(),
    emitOfferApplied: vi.fn(),
    emitOfferWithdrawnConflict: vi.fn(),
    emitOfferCancelled: vi.fn(),
    emitOfferAwarded: vi.fn(),
  },
}));

vi.mock("../../services/dashboard.service", () => ({
  default: {
    invalidateDashboardCache: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../../services/alert.service", () => ({
  default: {
    evaluateForStaff: vi.fn().mockResolvedValue([]),
  },
}));

describe("Replacement Offers - CSRF, Concurrency (MongoMemoryReplSet), PeriodLock & Security", () => {
  const originalEnv = {
    ACCESS_TOKEN_SECRET: process.env.ACCESS_TOKEN_SECRET,
    APP_ENV: process.env.APP_ENV,
    NODE_ENV: process.env.NODE_ENV,
    CLIENT_URL: process.env.CLIENT_URL,
    JWT_PORTAL_SECRET: process.env.JWT_PORTAL_SECRET,
  };

  const ACCESS_SECRET = "test_access_secret_replacement_offers";

  let serviceId: mongoose.Types.ObjectId;
  let otherServiceId: mongoose.Types.ObjectId;
  let positionId: mongoose.Types.ObjectId;
  let adminRoleId: mongoose.Types.ObjectId;
  let staffRoleId: mongoose.Types.ObjectId;
  let jefaStaffId: mongoose.Types.ObjectId;
  let jefaBearerToken: string;
  let salienteStaffId: mongoose.Types.ObjectId;
  let honorarioAId: mongoose.Types.ObjectId;
  let honorarioBId: mongoose.Types.ObjectId;
  let plantaStaffId: mongoose.Types.ObjectId;
  let honorarioACookie: string;
  let plantaCookie: string;

  beforeAll(async () => {
    process.env.ACCESS_TOKEN_SECRET = ACCESS_SECRET;
    await connect();
  }, 60000);

  afterAll(async () => {
    await closeDatabase();
    process.env.ACCESS_TOKEN_SECRET = originalEnv.ACCESS_TOKEN_SECRET;
    process.env.APP_ENV = originalEnv.APP_ENV;
    process.env.NODE_ENV = originalEnv.NODE_ENV;
    process.env.CLIENT_URL = originalEnv.CLIENT_URL;
    process.env.JWT_PORTAL_SECRET = originalEnv.JWT_PORTAL_SECRET;
  }, 30000);

  beforeEach(async () => {
    vi.clearAllMocks();
    await clearDatabase();

    // Ensure clean local/test env before each test
    delete process.env.APP_ENV;
    process.env.NODE_ENV = "test";
    process.env.JWT_PORTAL_SECRET = PORTAL_JWT_SECRET;

    const service = await Service.create({
      nombre: "Urgencias",
      codigo: "URG-01",
      activo: true,
    });
    const otherService = await Service.create({
      nombre: "UCI Adulto",
      codigo: "UCI-01",
      activo: true,
    });
    const position = await Position.create({
      name: "Técnico en Enfermería",
      position_code: "TENS",
      estamento: "TECNICO",
      isActive: true,
    });
    const adminRole = await Role.create({
      name: "Jefe de Servicio",
      code: "JEFE_SERVICIO",
      level: 50,
      permissions: ["shifts.view", "shifts.create", "shifts.update"],
      hasSystemAccess: true,
    });
    const staffRole = await Role.create({
      name: "Funcionario Clínico",
      code: "FUNCIONARIO",
      level: 10,
      permissions: [],
      hasSystemAccess: false,
    });

    serviceId = service._id as mongoose.Types.ObjectId;
    otherServiceId = otherService._id as mongoose.Types.ObjectId;
    positionId = position._id as mongoose.Types.ObjectId;
    adminRoleId = adminRole._id as mongoose.Types.ObjectId;
    staffRoleId = staffRole._id as mongoose.Types.ObjectId;

    const jefaStaff = await Staff.create({
      rut: "10.000.001-1",
      firstName: "Jefa",
      lastName: "Urgencias",
      birthDate: new Date("1985-05-01"),
      address: "Calle Hospital 100",
      phone: "+56911111111",
      email: "jefa@hospital.cl",
      city: "Santiago",
      contractType: "PLANTA",
      isActive: true,
      isDeleted: false,
      roleId: adminRoleId,
      positionId,
    });
    jefaStaffId = jefaStaff._id as mongoose.Types.ObjectId;

    const jefaAccount = await Account.create({
      staffId: jefaStaffId,
      rut: jefaStaff.rut,
      isActive: true,
    });
    jefaBearerToken = jwt.sign({ id: jefaAccount._id.toString() }, ACCESS_SECRET, {
      expiresIn: "1h",
    });

    const saliente = await Staff.create({
      rut: "11.111.111-1",
      firstName: "Maria",
      lastName: "Saliente",
      birthDate: new Date("1990-01-01"),
      address: "Av Salud 200",
      phone: "+56922222222",
      email: "saliente@hospital.cl",
      city: "Santiago",
      contractType: "CONTRATA",
      isActive: true,
      isDeleted: false,
      roleId: staffRoleId,
      positionId,
    });
    salienteStaffId = saliente._id as mongoose.Types.ObjectId;

    const honorarioA = await Staff.create({
      rut: "17.111.111-2",
      firstName: "Ana",
      lastName: "HonorarioA",
      birthDate: new Date("1992-03-15"),
      address: "Pasaje 1",
      phone: "+56933333333",
      email: "ana@hospital.cl",
      city: "Santiago",
      contractType: "HONORARIO",
      isActive: true,
      isDeleted: false,
      roleId: staffRoleId,
      positionId,
    });
    honorarioAId = honorarioA._id as mongoose.Types.ObjectId;

    const honorarioB = await Staff.create({
      rut: "18.222.222-3",
      firstName: "Beto",
      lastName: "HonorarioB",
      birthDate: new Date("1993-04-20"),
      address: "Pasaje 2",
      phone: "+56944444444",
      email: "beto@hospital.cl",
      city: "Santiago",
      contractType: "HONORARIO",
      isActive: true,
      isDeleted: false,
      roleId: staffRoleId,
      positionId,
    });
    honorarioBId = honorarioB._id as mongoose.Types.ObjectId;

    const plantaStaff = await Staff.create({
      rut: "12.333.333-4",
      firstName: "Pedro",
      lastName: "Planta",
      birthDate: new Date("1988-07-10"),
      address: "Pasaje 3",
      phone: "+56955555555",
      email: "planta@hospital.cl",
      city: "Santiago",
      contractType: "PLANTA",
      isActive: true,
      isDeleted: false,
      roleId: staffRoleId,
      positionId,
    });
    plantaStaffId = plantaStaff._id as mongoose.Types.ObjectId;

    honorarioACookie = `zuriapp_pwa_session=${jwt.sign(
      { staffId: honorarioAId.toString(), rut: honorarioA.rut },
      PORTAL_JWT_SECRET,
      { expiresIn: "1h" }
    )}`;

    plantaCookie = `zuriapp_pwa_session=${jwt.sign(
      { staffId: plantaStaffId.toString(), rut: plantaStaff.rut },
      PORTAL_JWT_SECRET,
      { expiresIn: "1h" }
    )}`;
  });

  describe("CSRF en rutas PWA mutadoras (F-01)", () => {
    it("rechaza con 403 POST /:id/apply y POST /:id/withdraw con Origin malicioso en APP_ENV=staging", async () => {
      const offer = await ReplacementOffer.create({
        serviceId,
        positionId,
        id_saliente: salienteStaffId,
        rut_saliente: "11.111.111-1",
        nombre_saliente: "Maria",
        apellido_saliente: "Saliente",
        motivo: "LICENCIA_MEDICA",
        tipo_turno: "LARGO",
        fecha_inicio: new Date("2026-10-10T11:00:00.000Z"),
        fecha_termino: new Date("2026-10-10T23:00:00.000Z"),
        creado_por: jefaStaffId,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "open",
        applicants: [{ staffId: honorarioAId, status: "pending", appliedAt: new Date() }],
      });

      const prevAppEnv = process.env.APP_ENV;
      const prevNodeEnv = process.env.NODE_ENV;
      const prevClientUrl = process.env.CLIENT_URL;
      const prevPortalSecret = process.env.JWT_PORTAL_SECRET;

      try {
        process.env.APP_ENV = "staging";
        process.env.NODE_ENV = "production";
        process.env.CLIENT_URL = "https://staging.zuriapp.cl";
        process.env.JWT_PORTAL_SECRET = "staging_secret_value";

        const stagingCookie = `zuriapp_pwa_session=${jwt.sign(
          { staffId: honorarioAId.toString(), rut: "17.111.111-2" },
          "staging_secret_value",
          { expiresIn: "1h" }
        )}`;

        // 1. Con Origin malicioso (bloqueado con 403 en staging)
        const resApplyOrigin = await request(app)
          .post(`/api/replacement-offers/${offer._id.toString()}/apply`)
          .set("Cookie", [stagingCookie])
          .set("Origin", "https://evil.com")
          .send({});

        expect(resApplyOrigin.status).toBe(403);
        expect(resApplyOrigin.body.success).toBe(false);

        const resWithdrawOrigin = await request(app)
          .post(`/api/replacement-offers/${offer._id.toString()}/withdraw`)
          .set("Cookie", [stagingCookie])
          .set("Origin", "https://evil.com")
          .send({});

        expect(resWithdrawOrigin.status).toBe(403);
        expect(resWithdrawOrigin.body.success).toBe(false);

        // 2. Sin Origin y con Referer malicioso (atraviesa CORS y prueba directamente verifyCsrfOrigin en la ruta)
        const resApplyReferer = await request(app)
          .post(`/api/replacement-offers/${offer._id.toString()}/apply`)
          .set("Cookie", [stagingCookie])
          .set("Referer", "https://evil.com/phishing")
          .send({});

        expect(resApplyReferer.status).toBe(403);
        expect(resApplyReferer.body.success).toBe(false);
        expect(resApplyReferer.body.message).toMatch(/CSRF|Origen/i);

        const resWithdrawReferer = await request(app)
          .post(`/api/replacement-offers/${offer._id.toString()}/withdraw`)
          .set("Cookie", [stagingCookie])
          .set("Referer", "https://evil.com/phishing")
          .send({});

        expect(resWithdrawReferer.status).toBe(403);
        expect(resWithdrawReferer.body.success).toBe(false);
        expect(resWithdrawReferer.body.message).toMatch(/CSRF|Origen/i);
      } finally {
        process.env.APP_ENV = prevAppEnv;
        process.env.NODE_ENV = prevNodeEnv;
        process.env.CLIENT_URL = prevClientUrl;
        process.env.JWT_PORTAL_SECRET = prevPortalSecret;
      }
    });
  });

  describe("Concurrencia real en MongoMemoryReplSet (F-11, F-20)", () => {
    it("adjudica atómicamente ante 2 awardOffer concurrentes: exactamente 1 éxito, 1 fallo, 1 Replacement y retiro en cascada", async () => {
      const mainOffer = await ReplacementOffer.create({
        serviceId,
        positionId,
        id_saliente: salienteStaffId,
        rut_saliente: "11.111.111-1",
        nombre_saliente: "Maria",
        apellido_saliente: "Saliente",
        motivo: "LICENCIA_MEDICA",
        tipo_turno: "LARGO",
        fecha_inicio: new Date("2026-10-12T11:00:00.000Z"),
        fecha_termino: new Date("2026-10-12T23:00:00.000Z"),
        creado_por: jefaStaffId,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "open",
        applicants: [
          { staffId: honorarioAId, status: "pending", appliedAt: new Date() },
          { staffId: honorarioBId, status: "pending", appliedAt: new Date() },
        ],
      });

      // Oferta conflictiva (mismo día noche) donde ambos están postulados
      const conflictingOffer = await ReplacementOffer.create({
        serviceId: otherServiceId,
        positionId,
        id_saliente: salienteStaffId,
        rut_saliente: "11.111.111-1",
        nombre_saliente: "Maria",
        apellido_saliente: "Saliente",
        motivo: "PERMISO_ADMINISTRATIVO",
        tipo_turno: "NOCHE",
        fecha_inicio: new Date("2026-10-12T23:00:00.000Z"),
        fecha_termino: new Date("2026-10-13T11:00:00.000Z"),
        creado_por: jefaStaffId,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "open",
        applicants: [
          { staffId: honorarioAId, status: "pending", appliedAt: new Date() },
          { staffId: honorarioBId, status: "pending", appliedAt: new Date() },
        ],
      });

      const results = await Promise.allSettled([
        ReplacementOfferService.awardOffer(
          mainOffer._id.toString(),
          honorarioAId.toString(),
          jefaStaffId.toString()
        ),
        ReplacementOfferService.awardOffer(
          mainOffer._id.toString(),
          honorarioBId.toString(),
          jefaStaffId.toString()
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const err = (rejected[0] as PromiseRejectedResult).reason as { status?: number };
      expect([400, 409]).toContain(err.status);

      const replacementsInDb = await Replacement.find({});
      expect(replacementsInDb).toHaveLength(1);

      const refreshedMain = await ReplacementOffer.findById(mainOffer._id).lean();
      expect(refreshedMain?.status).toBe("filled");
      expect(refreshedMain?.replacementId?.toString()).toBe(replacementsInDb[0]._id.toString());

      const winnerId = refreshedMain?.awardedStaffId?.toString();
      expect([honorarioAId.toString(), honorarioBId.toString()]).toContain(winnerId);

      // Verificar retiro en cascada de la oferta conflictiva para el ganador
      const refreshedConflict = await ReplacementOffer.findById(conflictingOffer._id).lean();
      const winnerInConflict = refreshedConflict?.applicants.find(
        (a) => a.staffId.toString() === winnerId
      );
      expect(winnerInConflict?.status).toBe("withdrawn_conflict");
    });

    it("evita postulaciones duplicadas ante 2 applyToOffer concurrentes del mismo funcionario", async () => {
      const offer = await ReplacementOffer.create({
        serviceId,
        positionId,
        id_saliente: salienteStaffId,
        rut_saliente: "11.111.111-1",
        nombre_saliente: "Maria",
        apellido_saliente: "Saliente",
        motivo: "LICENCIA_MEDICA",
        tipo_turno: "LARGO",
        fecha_inicio: new Date("2026-10-14T11:00:00.000Z"),
        fecha_termino: new Date("2026-10-14T23:00:00.000Z"),
        creado_por: jefaStaffId,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "open",
        applicants: [],
      });

      const results = await Promise.allSettled([
        ReplacementOfferService.applyToOffer(offer._id.toString(), honorarioAId.toString()),
        ReplacementOfferService.applyToOffer(offer._id.toString(), honorarioAId.toString()),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const refreshed = await ReplacementOffer.findById(offer._id).lean();
      expect(refreshed?.applicants).toHaveLength(1);
      expect(refreshed?.applicants[0].staffId.toString()).toBe(honorarioAId.toString());
    });
  });

  describe("Período Cerrado checkPeriodLock (F-19)", () => {
    it("rechaza con 403 PERIOD_LOCKED al crear o adjudicar una oferta en un mes CLOSED", async () => {
      await Period.create({
        month: 10,
        year: 2026,
        status: "CLOSED",
        closedAt: new Date(),
        closedBy: jefaStaffId,
      });

      const createRes = await request(app)
        .post("/api/replacement-offers")
        .set("Authorization", `Bearer ${jefaBearerToken}`)
        .send({
          serviceId: serviceId.toString(),
          positionId: positionId.toString(),
          id_saliente: salienteStaffId.toString(),
          motivo: "LICENCIA_MEDICA",
          tipo_turno: "LARGO",
          fecha_inicio: "2026-10-15T11:00:00.000Z",
          fecha_termino: "2026-10-15T23:00:00.000Z",
          expiresAt: new Date(Date.now() + 7200_000).toISOString(),
        });

      expect(createRes.status).toBe(403);
      expect(createRes.body.code).toBe("PERIOD_LOCKED");

      const existingOffer = await ReplacementOffer.create({
        serviceId,
        positionId,
        id_saliente: salienteStaffId,
        rut_saliente: "11.111.111-1",
        nombre_saliente: "Maria",
        apellido_saliente: "Saliente",
        motivo: "LICENCIA_MEDICA",
        tipo_turno: "LARGO",
        fecha_inicio: new Date("2026-10-15T11:00:00.000Z"),
        fecha_termino: new Date("2026-10-15T23:00:00.000Z"),
        creado_por: jefaStaffId,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "open",
        applicants: [{ staffId: honorarioAId, status: "pending", appliedAt: new Date() }],
      });

      const awardRes = await request(app)
        .post(`/api/replacement-offers/${existingOffer._id.toString()}/award`)
        .set("Authorization", `Bearer ${jefaBearerToken}`)
        .send({ targetStaffId: honorarioAId.toString() });

      expect(awardRes.status).toBe(403);
      expect(awardRes.body.code).toBe("PERIOD_LOCKED");
    });
  });

  describe("Restricción HONORARIO y Validación ObjectId (F-19, F-08)", () => {
    it("rechaza con 403 GET /api/replacement-offers/open si el funcionario es PLANTA", async () => {
      const res = await request(app)
        .get("/api/replacement-offers/open")
        .set("Cookie", [plantaCookie]);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });

    it("rechaza con 400 ObjectIds inválidos en /:id/apply, /:id/scoring y query GET /", async () => {
      const resApply = await request(app)
        .post("/api/replacement-offers/invalid-id/apply")
        .set("Cookie", [honorarioACookie])
        .send({});
      expect(resApply.status).toBe(400);

      const resScoring = await request(app)
        .get("/api/replacement-offers/invalid-id/scoring")
        .set("Authorization", `Bearer ${jefaBearerToken}`);
      expect(resScoring.status).toBe(400);

      const resQuery = await request(app)
        .get("/api/replacement-offers?serviceId=invalid-id")
        .set("Authorization", `Bearer ${jefaBearerToken}`);
      expect(resQuery.status).toBe(400);
    });
  });

  describe("Expiración idempotente con retirados y guard worker en test (F-20, F-06)", () => {
    it("marca desierta (OPS-04 high) si solo tiene postulantes retirados y es idempotente ante segunda ejecución", async () => {
      const offer = await ReplacementOffer.create({
        serviceId,
        positionId,
        id_saliente: salienteStaffId,
        rut_saliente: "11.111.111-1",
        nombre_saliente: "Maria",
        apellido_saliente: "Saliente",
        motivo: "LICENCIA_MEDICA",
        tipo_turno: "4TO_TURNO",
        fecha_inicio: new Date("2026-10-18T11:00:00.000Z"),
        fecha_termino: new Date("2026-10-18T23:00:00.000Z"),
        creado_por: jefaStaffId,
        expiresAt: new Date(Date.now() - 1000),
        status: "open",
        applicants: [
          { staffId: honorarioAId, status: "cancelled_by_staff", appliedAt: new Date() },
        ],
      });

      await ReplacementOfferService.processOfferExpiration(offer._id.toString());

      const refreshed = await ReplacementOffer.findById(offer._id).lean();
      expect(refreshed?.status).toBe("finalized");

      const alertsAfterFirst = await Alert.find({
        ruleId: "OPS-04",
        "context.offerId": offer._id.toString(),
      }).lean();
      expect(alertsAfterFirst).toHaveLength(1);
      expect(alertsAfterFirst[0].severity).toBe("high");

      // Segunda ejecución debe ser no-op idempotente
      await ReplacementOfferService.processOfferExpiration(offer._id.toString());

      const alertsAfterSecond = await Alert.find({
        ruleId: "OPS-04",
        "context.offerId": offer._id.toString(),
      }).lean();
      expect(alertsAfterSecond).toHaveLength(1);
    });

    it("setupReplacementOfferWorker() retorna null cuando NODE_ENV=test sin conectar BullMQ", async () => {
      const actualQueueModule = await vi.importActual<
        typeof import("../../queues/replacement-offer.queue")
      >("../../queues/replacement-offer.queue");

      const worker = actualQueueModule.setupReplacementOfferWorker();
      expect(worker).toBeNull();
    });
  });
});
