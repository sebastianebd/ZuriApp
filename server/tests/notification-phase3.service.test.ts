import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import mongoose from "mongoose";
import axios from "axios";
import * as webpush from "web-push";
import * as Sentry from "@sentry/node";
import { connect, closeDatabase, clearDatabase } from "./db-helper";
import Staff from "../models/staff.model";
import Role from "../models/role.model";
import Position from "../models/position.model";
import Service from "../models/service.model";
import Replacement from "../models/replacement.model";
import ReplacementOffer from "../models/replacement-offer.model";
import socketConfig from "../config/socket";
import socketService from "../services/socket.service";
import notificationService from "../services/notification.service";
import replacementService from "../services/replacement.service";
import ReplacementOfferService from "../services/replacement-offer.service";
import alertService from "../services/alert.service";
import { norm01Rule } from "../services/alert-rules/norm-01.rule";

vi.mock("axios", () => ({
  default: {
    post: vi.fn(),
  },
}));

vi.mock("web-push", async (importOriginal) => {
  const actual = await importOriginal<typeof import("web-push")>();
  return {
    ...actual,
    setVapidDetails: vi.fn(),
    sendNotification: vi.fn(),
  };
});

vi.mock("@sentry/node", () => ({
  captureException: vi.fn(),
}));

describe("Phase 3 Notifications, Socket PWA & Service Triggers - Integration", () => {
  const originalEnv = { ...process.env };
  const mockedAxiosPost = vi.mocked(axios.post);
  const mockedSendNotification = vi.mocked(webpush.sendNotification);
  const mockedSentryCapture = vi.mocked(Sentry.captureException);

  let roleId: mongoose.Types.ObjectId;
  let positionId: mongoose.Types.ObjectId;
  let serviceId: mongoose.Types.ObjectId;
  let creatorId: mongoose.Types.ObjectId;

  const createStaff = async (overrides: Record<string, unknown> = {}) => {
    const suffix = new mongoose.Types.ObjectId().toString().slice(-6);
    return Staff.create({
      rut: `16.${suffix.slice(0, 3)}.${suffix.slice(3)}-3`,
      firstName: "Sofia",
      lastName: "Mendez",
      birthDate: new Date("1991-04-12"),
      address: "Av. Salud 456",
      phone: "+56987654321",
      email: `sofia.${suffix}@hospital.cl`,
      city: "Santiago",
      contractType: "HONORARIO",
      isActive: true,
      isDeleted: false,
      roleId,
      positionId,
      pushSubscriptions: [
        {
          endpoint: `https://fcm.googleapis.com/fcm/send/sub-${suffix}`,
          keys: { p256dh: "p256dh-test", auth: "auth-test" },
          createdAt: new Date(),
        },
      ],
      ...overrides,
    });
  };

  beforeAll(async () => {
    await connect();
  }, 30000);

  afterAll(async () => {
    await closeDatabase();
  });

  beforeEach(async () => {
    await clearDatabase();
    vi.clearAllMocks();
    mockedAxiosPost.mockReset();
    mockedSendNotification.mockReset();

    process.env = { ...originalEnv };
    process.env.APP_ENV = "local";
    process.env.NODE_ENV = "test";
    process.env.ALLOW_REAL_EXTERNAL_APIS = "false";
    process.env.CLIENT_URL = "https://app.zuriapp.cl";
    process.env.VAPID_PUBLIC_KEY = "BTestPublicKey1234567890";
    process.env.VAPID_PRIVATE_KEY = "TestPrivateKey1234567890";
    process.env.VAPID_SUBJECT = "mailto:soporte@zuriapp.cl";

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
    const service = await Service.create({
      nombre: "UCI Adulto",
      codigo: "UCI",
      activo: true,
    });

    roleId = role._id as mongoose.Types.ObjectId;
    positionId = position._id as mongoose.Types.ObjectId;
    serviceId = service._id as mongoose.Types.ObjectId;

    const creator = await createStaff({
      rut: "10.000.000-1",
      contractType: "PLANTA",
    });
    creatorId = creator._id as mongoose.Types.ObjectId;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  describe("sendPortalMagicLink", () => {
    it("simula envío en modo local sin llamar a axios y retorna true", async () => {
      const staff = await createStaff();
      const result = await notificationService.sendPortalMagicLink(
        staff._id.toString(),
      );

      expect(result).toBe(true);
      expect(mockedAxiosPost).not.toHaveBeenCalled();
    });

    it("envía enlace directo ${CLIENT_URL}/portal/login SIN JWT ni token en la URL cuando envía real", async () => {
      process.env.APP_ENV = "staging";
      process.env.WHATSAPP_TOKEN = "meta-test-token";
      process.env.WHATSAPP_PHONE_ID = "123456789";
      mockedAxiosPost.mockResolvedValue({
        data: { messages: [{ id: "wamid.123" }] },
      });

      const staff = await createStaff({ phone: "+56955556666" });
      const result = await notificationService.sendPortalMagicLink(
        staff._id.toString(),
      );

      expect(result).toBe(true);
      expect(mockedAxiosPost).toHaveBeenCalledTimes(1);
      const axiosPayload = mockedAxiosPost.mock.calls[0][1] as {
        text: { body: string };
      };
      const bodyText = axiosPayload.text.body;
      expect(bodyText).toContain("https://app.zuriapp.cl/portal/login");
      expect(bodyText).not.toMatch(/token=|jwt=|eyJ/i);
    });
  });

  describe("notifyNormativeAlert", () => {
    it("no lanza excepción ante error externo de WhatsApp y reporta a Sentry", async () => {
      process.env.APP_ENV = "staging";
      process.env.WHATSAPP_TOKEN = "meta-test-token";
      process.env.WHATSAPP_PHONE_ID = "123456789";
      mockedAxiosPost.mockRejectedValue(new Error("Meta API timeout"));

      const coordinator = await createStaff({
        contractType: "PLANTA",
        phone: "+56977778888",
      });

      await expect(
        notificationService.notifyNormativeAlert([coordinator._id.toString()], {
          ruleId: "NORM-01",
          severity: "critical",
          message: "Descanso insuficiente detectado",
          serviceName: "UCI Adulto",
        }),
      ).resolves.toBeUndefined();

      expect(mockedSentryCapture).toHaveBeenCalled();
    });
  });

  describe("socketService.emitPortalNotification", () => {
    it("emite portal:notification exclusivamente a sala staff:${staffId} y nunca broadcast global", () => {
      const roomEmit = vi.fn();
      const globalEmit = vi.fn();
      const toMock = vi.fn().mockReturnValue({ emit: roomEmit });
      vi.spyOn(socketConfig, "getIO").mockReturnValue({
        to: toMock,
        emit: globalEmit,
      } as unknown as ReturnType<typeof socketConfig.getIO>);

      const payload = {
        id: "notif-1",
        type: "shift_cancelled",
        title: "Turno anulado",
        message: "Tu turno fue anulado",
        date: "2026-06-11T10:00:00.000Z",
      };

      socketService.emitPortalNotification("staff-abc", payload);

      expect(toMock).toHaveBeenCalledTimes(1);
      expect(toMock).toHaveBeenCalledWith("staff:staff-abc");
      expect(roomEmit).toHaveBeenCalledWith("portal:notification", payload);
      expect(globalEmit).not.toHaveBeenCalled();
    });
  });

  describe("replacement.service.ts - shift_cancelled con shiftChanges: false", () => {
    it("en anularReemplazo y finalizarReemplazo con shiftChanges: false omite Web Push pero emite portal:notification sin PII del saliente", async () => {
      process.env.APP_ENV = "staging";
      process.env.NODE_ENV = "production";
      mockedSendNotification.mockResolvedValue({} as never);

      const entrante = await createStaff({
        notificationPreferences: {
          shiftReminders: true,
          shiftChanges: false,
          openCallsEnabled: true,
          preferredServices: [],
          quietHours: { enabled: false, start: "22:00", end: "07:00" },
        },
      });
      const saliente = await createStaff({
        contractType: "PLANTA",
        rut: "18.888.777-6",
        firstName: "SalientePrivado",
        lastName: "ApellidoPrivado",
      });

      const repAnnul = await Replacement.create({
        id_saliente: saliente._id,
        rut_saliente: saliente.rut,
        nombre_saliente: saliente.firstName,
        apellido_saliente: saliente.lastName,
        motivo: "LICENCIA_MEDICA",
        id_entrante: entrante._id,
        rut_entrante: entrante.rut,
        nombre_entrante: entrante.firstName,
        apellido_entrante: entrante.lastName,
        tipo_turno: "LARGO",
        fecha_inicio: new Date("2026-06-15T00:00:00.000Z"),
        fecha_termino: new Date("2026-06-16T23:59:59.999Z"),
        servicio: serviceId,
        status: "PENDIENTE",
        creado_por: creatorId,
      });

      const repFinalize = await Replacement.create({
        id_saliente: saliente._id,
        rut_saliente: saliente.rut,
        nombre_saliente: saliente.firstName,
        apellido_saliente: saliente.lastName,
        motivo: "PRE_POST_NATAL",
        id_entrante: entrante._id,
        rut_entrante: entrante.rut,
        nombre_entrante: entrante.firstName,
        apellido_entrante: entrante.lastName,
        tipo_turno: "NOCHE",
        fecha_inicio: new Date("2026-06-18T00:00:00.000Z"),
        fecha_termino: new Date("2026-06-19T23:59:59.999Z"),
        servicio: serviceId,
        status: "EN CURSO",
        creado_por: creatorId,
      });

      const portalNotifSpy = vi.spyOn(socketService, "emitPortalNotification");
      const turnUpdateSpy = vi.spyOn(socketService, "emitTurnUpdate");

      await replacementService.anularReemplazo(repAnnul._id.toString());
      await replacementService.finalizarReemplazo(repFinalize._id.toString());

      // Esperar microtasks fire-and-forget
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(mockedSendNotification).not.toHaveBeenCalled();
      expect(turnUpdateSpy).toHaveBeenCalledWith(entrante._id.toString());
      expect(portalNotifSpy).toHaveBeenCalledTimes(2);
      expect(portalNotifSpy).toHaveBeenNthCalledWith(
        1,
        entrante._id.toString(),
        expect.objectContaining({ type: "shift_cancelled" }),
      );
      expect(portalNotifSpy).toHaveBeenNthCalledWith(
        2,
        entrante._id.toString(),
        expect.objectContaining({ type: "shift_cancelled" }),
      );

      // Privacidad PWA: sin PII del saliente ni motivo
      const allSerialized = JSON.stringify(portalNotifSpy.mock.calls);
      expect(allSerialized).not.toContain(saliente._id.toString());
      expect(allSerialized).not.toContain("18.888.777-6");
      expect(allSerialized).not.toContain("SalientePrivado");
      expect(allSerialized).not.toContain("ApellidoPrivado");
      expect(allSerialized).not.toContain("LICENCIA_MEDICA");
      expect(allSerialized).not.toContain("PRE_POST_NATAL");
    });
  });

  describe("replacement-offer.service.ts - privacidad PWA en awardOffer y processOfferExpiration", () => {
    it("awardOffer dispara shift_assigned al ganador y offer_finalized (Web Push + portal:notification) a otros postulantes sin PII de saliente", async () => {
      const saliente = await createStaff({
        contractType: "PLANTA",
        rut: "17.777.666-5",
        firstName: "TitularOculto",
        lastName: "FamiliaOculta",
      });
      const winner = await createStaff({ contractType: "HONORARIO" });
      const otherApplicant = await createStaff({ contractType: "HONORARIO" });

      const offer = await ReplacementOffer.create({
        serviceId,
        positionId,
        id_saliente: saliente._id,
        rut_saliente: saliente.rut,
        nombre_saliente: saliente.firstName,
        apellido_saliente: saliente.lastName,
        motivo: "LICENCIA_MEDICA",
        tipo_turno: "LARGO",
        fecha_inicio: new Date("2026-07-01T00:00:00.000Z"),
        fecha_termino: new Date("2026-07-02T23:59:59.999Z"),
        creado_por: creatorId,
        expiresAt: new Date(Date.now() + 3_600_000),
        status: "open",
        applicants: [
          { staffId: winner._id, appliedAt: new Date(), status: "pending" },
          {
            staffId: otherApplicant._id,
            appliedAt: new Date(),
            status: "pending",
          },
        ],
      });

      const sendWebPushSpy = vi.spyOn(notificationService, "sendWebPush");
      const portalNotifSpy = vi.spyOn(socketService, "emitPortalNotification");

      await ReplacementOfferService.awardOffer(
        offer._id.toString(),
        winner._id.toString(),
        creatorId.toString(),
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(sendWebPushSpy).toHaveBeenCalledWith(
        winner._id.toString(),
        expect.objectContaining({
          data: expect.objectContaining({ type: "shift_assigned" }),
        }),
        expect.any(Object),
      );

      expect(sendWebPushSpy).toHaveBeenCalledWith(
        otherApplicant._id.toString(),
        expect.objectContaining({
          data: expect.objectContaining({ type: "offer_finalized" }),
        }),
        expect.any(Object),
      );

      expect(portalNotifSpy).toHaveBeenCalledWith(
        otherApplicant._id.toString(),
        expect.objectContaining({ type: "offer_finalized" }),
      );

      const serialized = JSON.stringify([
        sendWebPushSpy.mock.calls,
        portalNotifSpy.mock.calls,
      ]);
      expect(serialized).not.toContain(saliente._id.toString());
      expect(serialized).not.toContain("17.777.666-5");
      expect(serialized).not.toContain("TitularOculto");
      expect(serialized).not.toContain("FamiliaOculta");
      expect(serialized).not.toContain("LICENCIA_MEDICA");
    });

    it("processOfferExpiration con postulantes activos dispara offer_finalized (Web Push + portal:notification) sin PII de saliente", async () => {
      const saliente = await createStaff({
        contractType: "PLANTA",
        rut: "16.666.555-4",
        firstName: "SalienteExp",
        lastName: "ApellidoExp",
      });
      const applicant = await createStaff({ contractType: "HONORARIO" });

      const offer = await ReplacementOffer.create({
        serviceId,
        positionId,
        id_saliente: saliente._id,
        rut_saliente: saliente.rut,
        nombre_saliente: saliente.firstName,
        apellido_saliente: saliente.lastName,
        motivo: "LICENCIA_MEDICA",
        tipo_turno: "NOCHE",
        fecha_inicio: new Date("2026-07-05T00:00:00.000Z"),
        fecha_termino: new Date("2026-07-06T23:59:59.999Z"),
        creado_por: creatorId,
        expiresAt: new Date(Date.now() - 1000),
        status: "open",
        applicants: [
          { staffId: applicant._id, appliedAt: new Date(), status: "pending" },
        ],
      });

      const sendWebPushSpy = vi.spyOn(notificationService, "sendWebPush");
      const portalNotifSpy = vi.spyOn(socketService, "emitPortalNotification");

      await ReplacementOfferService.processOfferExpiration(
        offer._id.toString(),
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(sendWebPushSpy).toHaveBeenCalledWith(
        applicant._id.toString(),
        expect.objectContaining({
          data: expect.objectContaining({ type: "offer_finalized" }),
        }),
        expect.any(Object),
      );
      expect(portalNotifSpy).toHaveBeenCalledWith(
        applicant._id.toString(),
        expect.objectContaining({ type: "offer_finalized" }),
      );

      const serialized = JSON.stringify([
        sendWebPushSpy.mock.calls,
        portalNotifSpy.mock.calls,
      ]);
      expect(serialized).not.toContain(saliente._id.toString());
      expect(serialized).not.toContain("16.666.555-4");
      expect(serialized).not.toContain("SalienteExp");
      expect(serialized).not.toContain("ApellidoExp");
      expect(serialized).not.toContain("LICENCIA_MEDICA");
    });

    it("createOffer y cancelOffer disparan new_offer y offer_finalized respectivamente sin PII de saliente", async () => {
      const saliente = await createStaff({
        contractType: "PLANTA",
        rut: "15.111.222-3",
        firstName: "TitularCreate",
        lastName: "ApellidoCreate",
      });
      const eligibleHonorario = await createStaff({
        contractType: "HONORARIO",
      });

      const sendWebPushSpy = vi.spyOn(notificationService, "sendWebPush");
      const portalNotifSpy = vi.spyOn(socketService, "emitPortalNotification");

      const created = await ReplacementOfferService.createOffer(
        {
          serviceId: serviceId.toString(),
          positionId: positionId.toString(),
          id_saliente: saliente._id.toString(),
          motivo: "LICENCIA_MEDICA",
          tipo_turno: "LARGO",
          fecha_inicio: "2026-07-10",
          fecha_termino: "2026-07-11",
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
        creatorId.toString(),
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(sendWebPushSpy).toHaveBeenCalledWith(
        eligibleHonorario._id.toString(),
        expect.objectContaining({
          data: expect.objectContaining({ type: "new_offer" }),
        }),
        expect.objectContaining({ serviceId: serviceId.toString() }),
      );

      await ReplacementOffer.updateOne(
        { _id: created.id },
        {
          $push: {
            applicants: {
              staffId: eligibleHonorario._id,
              appliedAt: new Date(),
              status: "pending",
            },
          },
        },
      );

      await ReplacementOfferService.cancelOffer(
        created.id,
        creatorId.toString(),
        "Motivo interno",
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(sendWebPushSpy).toHaveBeenCalledWith(
        eligibleHonorario._id.toString(),
        expect.objectContaining({
          data: expect.objectContaining({ type: "offer_finalized" }),
        }),
        expect.objectContaining({ serviceId: serviceId.toString() }),
      );
      expect(portalNotifSpy).toHaveBeenCalledWith(
        eligibleHonorario._id.toString(),
        expect.objectContaining({ type: "offer_finalized" }),
      );

      const serialized = JSON.stringify([
        sendWebPushSpy.mock.calls,
        portalNotifSpy.mock.calls,
      ]);
      expect(serialized).not.toContain(saliente._id.toString());
      expect(serialized).not.toContain("15.111.222-3");
      expect(serialized).not.toContain("TitularCreate");
      expect(serialized).not.toContain("ApellidoCreate");
      expect(serialized).not.toContain("LICENCIA_MEDICA");
    });
  });

  describe("alert.service.ts - notificación crítica a coordinadores", () => {
    it("dispara notifyNormativeAlert hacia coordinadores del servicio al crear alerta nueva critical", async () => {
      const coordinator = await createStaff({
        contractType: "PLANTA",
        phone: "+56999990000",
      });
      await Service.updateOne(
        { _id: serviceId },
        { $set: { coordinadores: [coordinator._id] } },
      );

      const evaluatedStaff = await createStaff({ contractType: "PLANTA" });

      vi.spyOn(norm01Rule, "evaluate").mockResolvedValue([
        {
          ruleId: "NORM-01",
          severity: "critical",
          category: "normative",
          staffId: evaluatedStaff._id.toString(),
          serviceId: serviceId.toString(),
          date: new Date("2026-07-15T00:00:00.000Z"),
          message: "Descanso menor a 12 horas detectado",
          context: {},
        },
      ]);

      const notifyAlertSpy = vi.spyOn(
        notificationService,
        "notifyNormativeAlert",
      );

      await alertService.evaluateForStaff(
        evaluatedStaff._id.toString(),
        serviceId.toString(),
        new Date("2026-07-15T00:00:00.000Z"),
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(notifyAlertSpy).toHaveBeenCalledTimes(1);
      expect(notifyAlertSpy).toHaveBeenCalledWith(
        [coordinator._id.toString()],
        expect.objectContaining({
          ruleId: "NORM-01",
          severity: "critical",
          serviceName: "UCI Adulto",
        }),
      );
    });
  });
});
