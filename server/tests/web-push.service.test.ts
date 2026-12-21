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
import * as webpush from "web-push";
import * as Sentry from "@sentry/node";
import { connect, closeDatabase, clearDatabase } from "./db-helper";
import Staff from "../models/staff.model";
import Role from "../models/role.model";
import Position from "../models/position.model";
import logger from "../config/logger.config";
import webPushService from "../services/web-push.service";
import type { WebPushPayload } from "../types/web-push.types";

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

describe("WebPushService - Integration", () => {
  const originalEnv = { ...process.env };
  const mockedSendNotification = vi.mocked(webpush.sendNotification);
  const mockedSetVapidDetails = vi.mocked(webpush.setVapidDetails);
  const mockedSentryCapture = vi.mocked(Sentry.captureException);

  let roleId: mongoose.Types.ObjectId;
  let positionId: mongoose.Types.ObjectId;

  const createStaff = async (overrides: Record<string, unknown> = {}) => {
    const suffix = new mongoose.Types.ObjectId().toString().slice(-6);
    return Staff.create({
      rut: `15.${suffix.slice(0, 3)}.${suffix.slice(3)}-K`,
      firstName: "Ana",
      lastName: "Torres",
      birthDate: new Date("1990-05-10"),
      address: "Av. Hospital 123",
      phone: "+56987654321",
      email: `ana.${suffix}@hospital.cl`,
      city: "Santiago",
      contractType: "HONORARIO",
      isActive: true,
      isDeleted: false,
      roleId,
      positionId,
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
    mockedSetVapidDetails.mockReset();
    mockedSendNotification.mockReset();

    process.env = { ...originalEnv };
    process.env.APP_ENV = "staging";
    process.env.NODE_ENV = "production";
    process.env.VAPID_PUBLIC_KEY = "BTestPublicKey1234567890abcdef";
    process.env.VAPID_PRIVATE_KEY = "TestPrivateKey1234567890abcdef";
    process.env.VAPID_SUBJECT = "mailto:soporte@zuriapp.cl";

    const role = await Role.create({
      name: "Funcionario",
      code: "STAFF",
      level: 10,
      permissions: [],
      hasSystemAccess: false,
    });
    const position = await Position.create({
      name: "Enfermero/a",
      position_code: "ENF",
      estamento: "PROFESIONAL",
      isActive: true,
    });
    roleId = role._id as mongoose.Types.ObjectId;
    positionId = position._id as mongoose.Types.ObjectId;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("poda automáticamente suscripciones con error 410 Gone manteniendo las demás y sin reportar a Sentry", async () => {
    const expiredEndpoint = "https://fcm.googleapis.com/fcm/send/expired-410";
    const activeEndpoint = "https://fcm.googleapis.com/fcm/send/active-ok";

    const staff = await createStaff({
      pushSubscriptions: [
        {
          endpoint: expiredEndpoint,
          keys: { p256dh: "p256dh-expired", auth: "auth-expired" },
          createdAt: new Date(),
        },
        {
          endpoint: activeEndpoint,
          keys: { p256dh: "p256dh-active", auth: "auth-active" },
          createdAt: new Date(),
        },
      ],
    });

    mockedSendNotification.mockImplementation(async (sub) => {
      if (sub.endpoint === expiredEndpoint) {
        throw new webpush.WebPushError("Gone", 410, {}, "Gone", expiredEndpoint);
      }
      return { statusCode: 201, body: "", headers: {} };
    });

    const payload: WebPushPayload = {
      title: "Nuevo turno asignado",
      body: "Tienes un nuevo turno en Urgencias",
      data: { url: "/portal/shifts", type: "shift_assigned" },
    };

    const result = await webPushService.sendToStaff(staff._id.toString(), payload);

    expect(result.sent).toBe(1);
    expect(result.pruned).toBe(1);
    expect(result.failed).toBe(0);
    expect(result.skipped).toBe(false);
    expect(mockedSendNotification).toHaveBeenCalledTimes(2);
    expect(mockedSentryCapture).not.toHaveBeenCalled();

    const updated = await Staff.findById(staff._id)
      .select("+pushSubscriptions")
      .lean();
    expect(updated?.pushSubscriptions).toHaveLength(1);
    expect(updated?.pushSubscriptions?.[0]?.endpoint).toBe(activeEndpoint);
  });

  it("poda automáticamente suscripciones con error 404 Not Found y conserva la suscripción activa", async () => {
    const missingEndpoint = "https://updates.push.services.mozilla.com/wpush/v2/gone-404";
    const activeEndpoint = "https://web.push.apple.com/QActiveSub";

    const staff = await createStaff({
      pushSubscriptions: [
        {
          endpoint: missingEndpoint,
          keys: { p256dh: "p256dh-404", auth: "auth-404" },
          createdAt: new Date(),
        },
        {
          endpoint: activeEndpoint,
          keys: { p256dh: "p256dh-ok", auth: "auth-ok" },
          createdAt: new Date(),
        },
      ],
    });

    mockedSendNotification.mockImplementation(async (sub) => {
      if (sub.endpoint === missingEndpoint) {
        throw new webpush.WebPushError(
          "Not Found",
          404,
          {},
          "Not Found",
          missingEndpoint,
        );
      }
      return { statusCode: 201, body: "", headers: {} };
    });

    const result = await webPushService.sendToStaff(staff._id.toString(), {
      title: "Recordatorio",
      body: "Turno mañana",
      data: { url: "/portal/shifts", type: "shift_assigned" },
    });

    expect(result.sent).toBe(1);
    expect(result.pruned).toBe(1);

    const updated = await Staff.findById(staff._id)
      .select("+pushSubscriptions")
      .lean();
    expect(updated?.pushSubscriptions?.map((s) => s.endpoint)).toEqual([
      activeEndpoint,
    ]);
  });

  it("captura errores 500 sin lanzar excepción, reporta a Sentry y nunca loguea keys.p256dh ni keys.auth", async () => {
    const secretP256dh = "SUPER_SECRET_P256DH_KEY_XYZ";
    const secretAuth = "SUPER_SECRET_AUTH_TOKEN_ABC";

    const staff = await createStaff({
      pushSubscriptions: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/server-error",
          keys: { p256dh: secretP256dh, auth: secretAuth },
          createdAt: new Date(),
        },
      ],
    });

    mockedSendNotification.mockRejectedValue(
      new webpush.WebPushError(
        "Internal Push Error",
        500,
        {},
        "Internal",
        "https://fcm.googleapis.com/fcm/send/server-error",
      ),
    );
    const errorLogSpy = vi.spyOn(logger, "error").mockImplementation(() => logger);
    const infoLogSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);

    const result = await webPushService.sendToStaff(staff._id.toString(), {
      title: "Turno",
      body: "Mensaje",
      data: { url: "/portal/home", type: "shift_assigned" },
    });

    expect(result.sent).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.pruned).toBe(0);
    expect(mockedSentryCapture).toHaveBeenCalledTimes(1);

    const allLogs = [
      ...errorLogSpy.mock.calls.flat().map(String),
      ...infoLogSpy.mock.calls.flat().map(String),
    ].join(" ");
    expect(allLogs).not.toContain(secretP256dh);
    expect(allLogs).not.toContain(secretAuth);

    const unchanged = await Staff.findById(staff._id)
      .select("+pushSubscriptions")
      .lean();
    expect(unchanged?.pushSubscriptions).toHaveLength(1);
  });

  it("respeta Quiet Hours 22:00–07:00 America/Santiago para new_offer/shift_reminder/offer_finalized pero shift_assigned ignora Quiet Hours", async () => {
    const staff = await createStaff({
      notificationPreferences: {
        shiftReminders: true,
        shiftChanges: true,
        openCallsEnabled: true,
        preferredServices: [],
        quietHours: { enabled: true, start: "22:00", end: "07:00" },
      },
      pushSubscriptions: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/qh-test",
          keys: { p256dh: "p256dh-qh", auth: "auth-qh" },
          createdAt: new Date(),
        },
      ],
    });

    mockedSendNotification.mockResolvedValue({
      statusCode: 201,
      body: "",
      headers: {},
    });

    // 2026-01-16T02:30:00Z -> 2026-01-15 23:30 America/Santiago (verano -03) -> dentro de Quiet Hours
    const quietNow = "2026-01-16T02:30:00Z";
    // 2026-01-16T17:00:00Z -> 2026-01-16 14:00 America/Santiago -> fuera de Quiet Hours
    const daytimeNow = "2026-01-16T17:00:00Z";

    const offerRes = await webPushService.sendToStaff(
      staff._id.toString(),
      {
        title: "Nueva oferta",
        body: "Turno disponible",
        data: { url: "/portal/offers", type: "new_offer" },
      },
      { now: quietNow },
    );
    expect(offerRes.skipped).toBe(true);
    expect(offerRes.reason).toBe("quiet_hours");

    const reminderRes = await webPushService.sendToStaff(
      staff._id.toString(),
      {
        title: "Recordatorio",
        body: "Turno mañana",
        data: { url: "/portal/shifts", type: "shift_reminder" },
      },
      { now: quietNow },
    );
    expect(reminderRes.skipped).toBe(true);
    expect(reminderRes.reason).toBe("quiet_hours");

    const finalizedRes = await webPushService.sendToStaff(
      staff._id.toString(),
      {
        title: "Oferta cerrada",
        body: "La oferta finalizó",
        data: { url: "/portal/offers", type: "offer_finalized" },
      },
      { now: quietNow },
    );
    expect(finalizedRes.skipped).toBe(true);
    expect(finalizedRes.reason).toBe("quiet_hours");
    expect(mockedSendNotification).not.toHaveBeenCalled();

    // shift_assigned ignora Quiet Hours
    const assignedRes = await webPushService.sendToStaff(
      staff._id.toString(),
      {
        title: "Turno adjudicado",
        body: "Te adjudicaron un turno",
        data: { url: "/portal/shifts", type: "shift_assigned" },
      },
      { now: quietNow },
    );
    expect(assignedRes.skipped).toBe(false);
    expect(assignedRes.sent).toBe(1);
    expect(mockedSendNotification).toHaveBeenCalledTimes(1);

    // Fuera de Quiet Hours, new_offer sí se envía
    const dayOfferRes = await webPushService.sendToStaff(
      staff._id.toString(),
      {
        title: "Nueva oferta",
        body: "Turno disponible",
        data: { url: "/portal/offers", type: "new_offer" },
      },
      { now: daytimeNow },
    );
    expect(dayOfferRes.skipped).toBe(false);
    expect(dayOfferRes.sent).toBe(1);
    expect(mockedSendNotification).toHaveBeenCalledTimes(2);
  });

  it("respeta preferredServices en new_offer cuando el arreglo no está vacío", async () => {
    const serviceA = new mongoose.Types.ObjectId();
    const serviceB = new mongoose.Types.ObjectId();

    const staff = await createStaff({
      notificationPreferences: {
        shiftReminders: true,
        shiftChanges: true,
        openCallsEnabled: true,
        preferredServices: [serviceA],
        quietHours: { enabled: false, start: "22:00", end: "07:00" },
      },
      pushSubscriptions: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/pref-service",
          keys: { p256dh: "p256dh-svc", auth: "auth-svc" },
          createdAt: new Date(),
        },
      ],
    });

    mockedSendNotification.mockResolvedValue({
      statusCode: 201,
      body: "",
      headers: {},
    });

    const skippedRes = await webPushService.sendToStaff(
      staff._id.toString(),
      {
        title: "Nueva oferta",
        body: "Servicio B",
        data: { url: "/portal/offers", type: "new_offer" },
      },
      { serviceId: serviceB.toString() },
    );
    expect(skippedRes.skipped).toBe(true);
    expect(skippedRes.reason).toBe("service_not_preferred");
    expect(mockedSendNotification).not.toHaveBeenCalled();

    const allowedRes = await webPushService.sendToStaff(
      staff._id.toString(),
      {
        title: "Nueva oferta",
        body: "Servicio A",
        data: { url: "/portal/offers", type: "new_offer" },
      },
      { serviceId: serviceA.toString() },
    );
    expect(allowedRes.skipped).toBe(false);
    expect(allowedRes.sent).toBe(1);
    expect(mockedSendNotification).toHaveBeenCalledTimes(1);
  });

  it("omite Web Push en shift_cancelled cuando shiftChanges es false, pero permite shift_cancelled en Quiet Hours si shiftChanges es true", async () => {
    const staffOptOut = await createStaff({
      notificationPreferences: {
        shiftReminders: true,
        shiftChanges: false,
        openCallsEnabled: true,
        preferredServices: [],
        quietHours: { enabled: true, start: "22:00", end: "07:00" },
      },
      pushSubscriptions: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/optout",
          keys: { p256dh: "p256dh-1", auth: "auth-1" },
          createdAt: new Date(),
        },
      ],
    });

    const staffOptIn = await createStaff({
      notificationPreferences: {
        shiftReminders: true,
        shiftChanges: true,
        openCallsEnabled: true,
        preferredServices: [],
        quietHours: { enabled: true, start: "22:00", end: "07:00" },
      },
      pushSubscriptions: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/optin",
          keys: { p256dh: "p256dh-2", auth: "auth-2" },
          createdAt: new Date(),
        },
      ],
    });

    mockedSendNotification.mockResolvedValue({
      statusCode: 201,
      body: "",
      headers: {},
    });

    const quietNow = "2026-01-16T02:30:00Z"; // 23:30 Chile

    const resOptOut = await webPushService.sendToStaff(
      staffOptOut._id.toString(),
      {
        title: "Turno cancelado",
        body: "Tu turno fue modificado",
        data: { url: "/portal/shifts", type: "shift_cancelled" },
      },
      { now: quietNow },
    );
    expect(resOptOut.skipped).toBe(true);
    expect(resOptOut.reason).toBe("preference_disabled");
    expect(mockedSendNotification).not.toHaveBeenCalled();

    const resOptIn = await webPushService.sendToStaff(
      staffOptIn._id.toString(),
      {
        title: "Turno cancelado",
        body: "Tu turno fue modificado",
        data: { url: "/portal/shifts", type: "shift_cancelled" },
      },
      { now: quietNow },
    );
    expect(resOptIn.skipped).toBe(false);
    expect(resOptIn.sent).toBe(1);
    expect(mockedSendNotification).toHaveBeenCalledTimes(1);
  });

  it("simula envío en modo local sin ALLOW_REAL_EXTERNAL_APIS y no invoca webpush.sendNotification", async () => {
    process.env.APP_ENV = "local";
    process.env.NODE_ENV = "development";
    delete process.env.ALLOW_REAL_EXTERNAL_APIS;
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;

    const staff = await createStaff({
      pushSubscriptions: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/local-mock",
          keys: { p256dh: "secret-p256dh-local", auth: "secret-auth-local" },
          createdAt: new Date(),
        },
      ],
    });

    const infoSpy = vi.spyOn(logger, "info").mockImplementation(() => logger);

    const result = await webPushService.sendToStaff(staff._id.toString(), {
      title: "Turno asignado",
      body: "Servicio Medicina",
      data: { url: "/portal/shifts", type: "shift_assigned" },
    });

    expect(result.sent).toBe(1);
    expect(result.skipped).toBe(false);
    expect(result.reason).toBe("mock_local");
    expect(mockedSendNotification).not.toHaveBeenCalled();

    const logged = infoSpy.mock.calls.flat().map(String).join(" ");
    expect(logged).not.toContain("secret-p256dh-local");
    expect(logged).not.toContain("secret-auth-local");
  });

  it("nunca expone PII de titular saliente ni motivo en el payload enviado al Push Service", async () => {
    const staff = await createStaff({
      pushSubscriptions: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/privacy-check",
          keys: { p256dh: "p256dh-priv", auth: "auth-priv" },
          createdAt: new Date(),
        },
      ],
    });

    mockedSendNotification.mockResolvedValue({
      statusCode: 201,
      body: "",
      headers: {},
    });

    // Simular payload contaminado en runtime con campos prohibidos por privacidad PWA
    const contaminatedPayload = {
      title: "Turno disponible",
      body: "Servicio Urgencias",
      id_saliente: "507f1f77bcf86cd799439011",
      rut_saliente: "11.222.333-4",
      nombre_saliente: "Carlos",
      apellido_saliente: "Saliente",
      motivo: "LICENCIA_MEDICA",
      data: {
        url: "/portal/offers",
        type: "new_offer",
        id_saliente: "507f1f77bcf86cd799439011",
        rut_saliente: "11.222.333-4",
        nombre_saliente: "Carlos",
        apellido_saliente: "Saliente",
        motivo: "LICENCIA_MEDICA",
      },
    } as unknown as WebPushPayload;

    await webPushService.sendToStaff(staff._id.toString(), contaminatedPayload, {
      now: "2026-01-16T17:00:00Z",
    });

    expect(mockedSendNotification).toHaveBeenCalledTimes(1);
    const serialized = String(mockedSendNotification.mock.calls[0][1]);
    expect(serialized).not.toContain("id_saliente");
    expect(serialized).not.toContain("rut_saliente");
    expect(serialized).not.toContain("nombre_saliente");
    expect(serialized).not.toContain("apellido_saliente");
    expect(serialized).not.toContain("motivo");
    expect(serialized).not.toContain("LICENCIA_MEDICA");
    expect(serialized).not.toContain("11.222.333-4");

    const parsed = JSON.parse(serialized) as WebPushPayload;
    expect(parsed).toEqual({
      title: "Turno disponible",
      body: "Servicio Urgencias",
      data: {
        url: "/portal/offers",
        type: "new_offer",
      },
    });
  });
});
