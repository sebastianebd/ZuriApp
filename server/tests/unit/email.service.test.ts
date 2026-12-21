import { describe, it, expect, vi, beforeEach } from "vitest";

const sendMock = vi.fn();

vi.mock("resend", () => ({
  Resend: class MockResend {
    emails = {
      send: sendMock,
    };
  },
}));

const loggerMock = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
};

vi.mock("../../config/logger.config", () => ({
  default: loggerMock,
}));

const envMock = {
  isLocal: true,
  ALLOW_REAL_EXTERNAL_APIS: false,
  CLIENT_URL: "https://app.zuri.cl",
};

vi.mock("../../config/env.config", () => ({
  default: envMock,
}));

const emailConfigMock = {
  resendApiKey: "" as string | undefined,
  from: "no-reply@zuri.cl",
};

vi.mock("../../config/email.config", () => ({
  emailConfig: emailConfigMock,
}));

describe("Email Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    envMock.isLocal = true;
    envMock.ALLOW_REAL_EXTERNAL_APIS = false;
    emailConfigMock.resendApiKey = "";
  });

  it("en modo local sin ALLOW_REAL_EXTERNAL_APIS simula el envío y no llama a Resend", async () => {
    const { default: emailService } = await import("../../services/email.service");

    const result = await emailService.sendWelcomeEmail(
      "juan@hospital.cl",
      "Juan Pérez",
      "12.345.678-9",
      "https://app.zuri.cl/setup-password?token=secret-local-token",
    );

    expect(result).toEqual({ id: "local-simulated-email" });
    expect(sendMock).not.toHaveBeenCalled();
    expect(loggerMock.info).toHaveBeenCalled();
  });

  it("envía vía Resend cuando ALLOW_REAL_EXTERNAL_APIS=true y retorna data", async () => {
    envMock.isLocal = true;
    envMock.ALLOW_REAL_EXTERNAL_APIS = true;
    emailConfigMock.resendApiKey = "re_test_key";
    sendMock.mockResolvedValue({ data: { id: "resend-123" }, error: null });

    const { default: emailService } = await import("../../services/email.service");
    const result = await emailService.sendWelcomeEmail(
      "maria@hospital.cl",
      "María Soto",
      "11.111.111-1",
      "https://app.zuri.cl/setup-password?token=tok-1",
      true,
    );

    expect(result).toEqual({ id: "resend-123" });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0]).toMatchObject({
      from: "no-reply@zuri.cl",
      to: ["maria@hospital.cl"],
      subject: "ZuriApp - Restablecer Contraseña",
    });
  });

  it("en local con ALLOW_REAL_EXTERNAL_APIS=true hace fallback simulado si Resend falla", async () => {
    envMock.isLocal = true;
    envMock.ALLOW_REAL_EXTERNAL_APIS = true;
    emailConfigMock.resendApiKey = "re_test_key";
    sendMock.mockResolvedValue({ data: null, error: { message: "Rate limit" } });

    const { default: emailService } = await import("../../services/email.service");
    const result = await emailService.sendWelcomeEmail(
      "maria@hospital.cl",
      "María Soto",
      "11.111.111-1",
      "https://app.zuri.cl/setup-password?token=tok-2",
    );

    expect(result).toEqual({ id: "local-fallback-email" });
    expect(loggerMock.error).toHaveBeenCalled();
  });

  it("fuera de env.isLocal lanza error cuando falta RESEND_API_KEY y NUNCA loguea resetLink/token", async () => {
    envMock.isLocal = false;
    envMock.ALLOW_REAL_EXTERNAL_APIS = false;
    emailConfigMock.resendApiKey = "";
    const secretLink = "https://app.zuri.cl/setup-password?token=SUPER_SECRET_TOKEN_XYZ";

    const { default: emailService } = await import("../../services/email.service");

    await expect(
      emailService.sendWelcomeEmail("prod@hospital.cl", "Prod User", "9.999.999-9", secretLink, true),
    ).rejects.toThrow("Configuración de correo faltante");

    const allLogs = [
      ...loggerMock.info.mock.calls.flat(),
      ...loggerMock.warn.mock.calls.flat(),
      ...loggerMock.error.mock.calls.flat(),
    ].join(" ");
    expect(allLogs).not.toContain(secretLink);
    expect(allLogs).not.toContain("SUPER_SECRET_TOKEN_XYZ");
  });

  it("fuera de env.isLocal propaga error de Resend sin loguear resetLink ni token", async () => {
    envMock.isLocal = false;
    emailConfigMock.resendApiKey = "re_prod_key";
    sendMock.mockResolvedValue({ data: null, error: { message: "API Down" } });
    const secretLink = "https://app.zuri.cl/setup-password?token=NEVER_LOG_THIS_TOKEN";

    const { default: emailService } = await import("../../services/email.service");

    await expect(
      emailService.sendWelcomeEmail("prod@hospital.cl", "Prod User", "9.999.999-9", secretLink, true),
    ).rejects.toThrow("Resend Error: API Down");

    const allLogs = [
      ...loggerMock.info.mock.calls.flat(),
      ...loggerMock.warn.mock.calls.flat(),
      ...loggerMock.error.mock.calls.flat(),
    ].join(" ");
    expect(allLogs).not.toContain(secretLink);
    expect(allLogs).not.toContain("NEVER_LOG_THIS_TOKEN");
  });

  it("sendTemplatedEmail resuelve template otl-welcome y construye resetLink desde token", async () => {
    envMock.isLocal = false;
    emailConfigMock.resendApiKey = "re_prod_key";
    sendMock.mockResolvedValue({ data: { id: "tpl-1" }, error: null });

    const { default: emailService } = await import("../../services/email.service");

    const result = await emailService.sendTemplatedEmail(
      "new@hospital.cl",
      "Bienvenido",
      "otl-welcome",
      {
        name: "Carlos",
        rut: "10.000.000-0",
        token: "RAW_TOKEN_ABC",
      },
    );

    expect(result).toEqual({ id: "tpl-1" });
    expect(sendMock.mock.calls[0][0].html).toContain(
      "https://app.zuri.cl/setup-password?token=RAW_TOKEN_ABC",
    );

    const allLogs = [
      ...loggerMock.info.mock.calls.flat(),
      ...loggerMock.warn.mock.calls.flat(),
      ...loggerMock.error.mock.calls.flat(),
    ].join(" ");
    expect(allLogs).not.toContain("RAW_TOKEN_ABC");
  });

  it("sendTemplatedEmail lanza error si el template no existe", async () => {
    const { default: emailService } = await import("../../services/email.service");
    await expect(
      emailService.sendTemplatedEmail("x@hospital.cl", "Asunto", "unknown-tpl", {}),
    ).rejects.toThrow("Template unknown-tpl not found");
  });
});
