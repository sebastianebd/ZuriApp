import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import notificationService from "../../services/notification.service";
import axios from "axios";
import StaffService from "../../services/staff.service";
import logger from "../../config/logger.config";
import * as Sentry from "@sentry/node";

vi.mock("../../services/staff.service");
vi.mock("../../config/logger.config", () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock("@sentry/node", () => ({
  captureException: vi.fn(),
}));
vi.mock("axios");

describe("Notification Service", () => {
  const originalAppEnv = process.env.APP_ENV;
  const originalAllowReal = process.env.ALLOW_REAL_EXTERNAL_APIS;
  const originalToken = process.env.WHATSAPP_TOKEN;
  const originalPhoneId = process.env.WHATSAPP_PHONE_ID;
  const originalOtpTemplate = process.env.WHATSAPP_OTP_TEMPLATE_NAME;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    // 2026-06-15 15:00 UTC = 11:00 America/Santiago (fuera de Quiet Hours 22:00-07:00)
    vi.setSystemTime(new Date("2026-06-15T15:00:00.000Z"));
    delete process.env.APP_ENV;
    delete process.env.WHATSAPP_OTP_TEMPLATE_NAME;
    process.env.ALLOW_REAL_EXTERNAL_APIS = "true";
    process.env.WHATSAPP_TOKEN = "TEST_TOKEN";
    process.env.WHATSAPP_PHONE_ID = "TEST_PHONE_ID";
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalAppEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = originalAppEnv;

    if (originalAllowReal === undefined) delete process.env.ALLOW_REAL_EXTERNAL_APIS;
    else process.env.ALLOW_REAL_EXTERNAL_APIS = originalAllowReal;

    if (originalToken === undefined) delete process.env.WHATSAPP_TOKEN;
    else process.env.WHATSAPP_TOKEN = originalToken;

    if (originalPhoneId === undefined) delete process.env.WHATSAPP_PHONE_ID;
    else process.env.WHATSAPP_PHONE_ID = originalPhoneId;

    if (originalOtpTemplate === undefined) delete process.env.WHATSAPP_OTP_TEMPLATE_NAME;
    else process.env.WHATSAPP_OTP_TEMPLATE_NAME = originalOtpTemplate;
  });

  it("debería enviar un mensaje de WhatsApp sin exponer datos del saliente ni motivo, con link TZ Chile y timeout 10000", async () => {
    const mockStaff = {
      _id: "123",
      firstName: "Juan",
      lastName: "Perez",
      phone: "+56912345678",
    };
    vi.mocked(StaffService.getStaffById).mockResolvedValue(mockStaff as never);

    // 2026-05-01T02:00:00Z = 2026-04-30 22:00 en America/Santiago (mes 4)
    const mockReplacement = {
      id_entrante: "123",
      nombre_saliente: "Maria",
      apellido_saliente: "Gonzalez",
      rut_saliente: "11.222.333-4",
      motivo: "LICENCIA_MEDICA",
      servicio: "UCI",
      tipo_turno: "Largo",
      fecha_inicio: new Date("2026-05-01T02:00:00.000Z"),
      fecha_termino: new Date("2026-05-01T14:00:00.000Z"),
    };

    const axiosPostMock = vi.mocked(axios.post);
    axiosPostMock.mockResolvedValue({
      data: { messages: [{ id: "mock_msg_id" }] },
    });

    await notificationService.notifyReplacement(mockReplacement as never);

    expect(StaffService.getStaffById).toHaveBeenCalledWith("123");
    expect(axiosPostMock).toHaveBeenCalledTimes(1);

    const [, payload, config] = axiosPostMock.mock.calls[0] as [
      string,
      { to: string; text: { body: string } },
      { timeout?: number; headers?: Record<string, string> },
    ];

    expect(payload.to).toBe("56912345678");
    expect(config.timeout).toBe(10000);

    // Privacidad PWA: nunca exponer saliente ni motivo
    expect(payload.text.body).not.toContain("Maria");
    expect(payload.text.body).not.toContain("Gonzalez");
    expect(payload.text.body).not.toContain("Reemplazas a");
    expect(payload.text.body).not.toContain("LICENCIA_MEDICA");

    // Sí contiene servicio, fechas, turno y deep-link con mes/año en America/Santiago
    expect(payload.text.body).toContain("*Servicio:* UCI");
    expect(payload.text.body).toContain("*Turno:* Largo");
    expect(payload.text.body).toContain("mi-calendario?uid=123&month=4&year=2026");
  });

  it("debería loguear un warning si el usuario no tiene teléfono", async () => {
    const mockStaff = {
      _id: "123",
      firstName: "Juan",
    };
    vi.mocked(StaffService.getStaffById).mockResolvedValue(mockStaff as never);

    await notificationService.notifyReplacement({ id_entrante: "123" } as never);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("Omitiendo notificación"),
    );
    expect(axios.post).not.toHaveBeenCalled();
  });

  it("en fallo de Meta API usa timeout 10000, reporta a Sentry, loguea con teléfono enmascarado fuera de local y retorna false", async () => {
    process.env.APP_ENV = "production";
    const metaError = new Error("timeout of 10000ms exceeded");
    const axiosPostMock = vi.mocked(axios.post);
    axiosPostMock.mockRejectedValueOnce(metaError);

    const ok = await notificationService.sendWhatsApp("+56912345678", "Hola");

    expect(ok).toBe(false);
    expect(axiosPostMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      expect.objectContaining({ timeout: 10000 }),
    );
    expect(Sentry.captureException).toHaveBeenCalledWith(metaError);
    expect(logger.error).toHaveBeenCalledWith(
      expect.not.stringContaining("+56912345678"),
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining("5678"),
    );
  });

  it("en sendWhatsAppTemplate usa timeout 10000 y reporta errores a Sentry", async () => {
    const metaError = new Error("Meta 500");
    const axiosPostMock = vi.mocked(axios.post);
    axiosPostMock.mockRejectedValueOnce(metaError);

    const ok = await notificationService.sendWhatsAppTemplate(
      "+56912345678",
      "zuriapp_otp",
      "es",
      [{ type: "text", text: "123456" }],
    );

    expect(ok).toBe(false);
    expect(axiosPostMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      expect.objectContaining({ timeout: 10000 }),
    );
    expect(Sentry.captureException).toHaveBeenCalledWith(metaError);
  });

  it("dentro de Quiet Hours (22:30 hora Chile) omite notifyReplacement y notifyShiftAssignment pero permite sendOTP", async () => {
    // 2026-06-16 02:30 UTC = 2026-06-15 22:30 America/Santiago (CLT UTC-4)
    vi.setSystemTime(new Date("2026-06-16T02:30:00.000Z"));

    const mockStaff = {
      _id: "123",
      firstName: "Juan",
      lastName: "Perez",
      phone: "+56912345678",
      notificationPreferences: {
        quietHours: {
          enabled: true,
          start: "22:00",
          end: "07:00",
        },
      },
    };
    vi.mocked(StaffService.getStaffById).mockResolvedValue(mockStaff as never);

    const axiosPostMock = vi.mocked(axios.post);
    axiosPostMock.mockResolvedValue({
      data: { messages: [{ id: "mock_otp_id" }] },
    });

    await notificationService.notifyReplacement({
      id_entrante: "123",
      servicio: "UCI",
      tipo_turno: "Largo",
      fecha_inicio: new Date("2026-06-20T12:00:00.000Z"),
      fecha_termino: new Date("2026-06-21T00:00:00.000Z"),
    } as never);

    await notificationService.notifyShiftAssignment({
      staffId: mockStaff,
      turn_type_name: "4to Turno",
      service: "Urgencias",
      start_date: new Date("2026-06-20T00:00:00.000Z"),
      end_date: new Date("2026-06-30T00:00:00.000Z"),
    });

    expect(axiosPostMock).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining("5678"),
    );
    expect(logger.info).not.toHaveBeenCalledWith(
      expect.stringContaining("+56912345678"),
    );

    // sendOTP está exento de Quiet Hours
    const otpSent = await notificationService.sendOTP("+56912345678", "654321");
    expect(otpSent).toBe(true);
    expect(axiosPostMock).toHaveBeenCalledTimes(1);
  });

  it("si notificationPreferences.quietHours.enabled === false, notifyReplacement sí envía en horario nocturno", async () => {
    // 2026-06-16 02:30 UTC = 22:30 hora Chile
    vi.setSystemTime(new Date("2026-06-16T02:30:00.000Z"));

    const mockStaff = {
      _id: "123",
      firstName: "Juan",
      lastName: "Perez",
      phone: "+56912345678",
      notificationPreferences: {
        quietHours: {
          enabled: false,
          start: "22:00",
          end: "07:00",
        },
      },
    };
    vi.mocked(StaffService.getStaffById).mockResolvedValue(mockStaff as never);

    const axiosPostMock = vi.mocked(axios.post);
    axiosPostMock.mockResolvedValue({
      data: { messages: [{ id: "mock_msg_id" }] },
    });

    await notificationService.notifyReplacement({
      id_entrante: "123",
      servicio: "UCI",
      tipo_turno: "Noche",
      fecha_inicio: new Date("2026-06-20T12:00:00.000Z"),
      fecha_termino: new Date("2026-06-21T00:00:00.000Z"),
    } as never);

    expect(axiosPostMock).toHaveBeenCalledTimes(1);
  });
});
