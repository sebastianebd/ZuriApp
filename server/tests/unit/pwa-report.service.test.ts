import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import PwaReportService from "../../services/pwa-report.service";
import Staff from "../../models/staff.model";
import Replacement from "../../models/replacement.model";
import { AppError } from "../../errors/app-error";

const { mockSetContent, mockPdf, mockNewPage, mockBrowserClose, mockLaunch } =
  vi.hoisted(() => {
    const mockSetContent = vi.fn().mockResolvedValue(undefined);
    const mockPdf = vi.fn().mockResolvedValue(Buffer.from("%PDF-1.4-MOCK"));
    const mockNewPage = vi.fn().mockResolvedValue({
      setContent: mockSetContent,
      pdf: mockPdf,
    });
    const mockBrowserClose = vi.fn().mockResolvedValue(undefined);
    const mockLaunch = vi.fn().mockResolvedValue({
      newPage: mockNewPage,
      close: mockBrowserClose,
    });
    return {
      mockSetContent,
      mockPdf,
      mockNewPage,
      mockBrowserClose,
      mockLaunch,
    };
  });

vi.mock("puppeteer", () => ({
  default: { launch: mockLaunch },
  launch: mockLaunch,
}));

vi.mock("../../models/staff.model", () => ({
  default: {
    findById: vi.fn(),
  },
}));

vi.mock("../../models/replacement.model", () => ({
  default: {
    findById: vi.fn(),
  },
}));

vi.mock("../../config/logger.config", () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe("PwaReportService — Privacidad PWA, XSS, TZ Chile y Puppeteer lifecycle", () => {
  const originalExecutablePath = process.env.PUPPETEER_EXECUTABLE_PATH;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSetContent.mockResolvedValue(undefined);
    mockPdf.mockResolvedValue(Buffer.from("%PDF-1.4-MOCK"));
    mockNewPage.mockResolvedValue({
      setContent: mockSetContent,
      pdf: mockPdf,
    });
    mockBrowserClose.mockResolvedValue(undefined);
    mockLaunch.mockResolvedValue({
      newPage: mockNewPage,
      close: mockBrowserClose,
    });
    process.env.PUPPETEER_EXECUTABLE_PATH = "/usr/bin/chromium-test";
  });

  afterEach(() => {
    if (originalExecutablePath === undefined) {
      delete process.env.PUPPETEER_EXECUTABLE_PATH;
    } else {
      process.env.PUPPETEER_EXECUTABLE_PATH = originalExecutablePath;
    }
  });

  it("generateVoucherPDF omite motivo/Causal y datos del saliente, usa año en America/Santiago y cierra browser", async () => {
    const entranteId = "507f1f77bcf86cd799439011";
    const salienteId = "507f1f77bcf86cd799439022";
    const replacementId = "507f1f77bcf86cd7994390aa";

    const mockReplacement = {
      _id: replacementId,
      id_entrante: { _id: entranteId, firstName: "Carlos", lastName: "Soto" },
      id_saliente: { _id: salienteId, firstName: "Juan", lastName: "Pérez" },
      rut_saliente: "11.111.111-1",
      nombre_saliente: "Juan",
      apellido_saliente: "Pérez",
      motivo: "LICENCIA_MEDICA",
      tipo_turno: "Largo",
      servicio: { nombre: "UCI Adulto" },
      // 2026-01-01T01:30:00Z corresponde a 2025-12-31 22:30 en America/Santiago (UTC-3 verano)
      fecha_inicio: new Date("2026-01-01T01:30:00.000Z"),
      fecha_termino: new Date("2026-01-01T13:30:00.000Z"),
    };

    vi.mocked(Replacement.findById).mockReturnValue({
      populate: vi.fn().mockResolvedValue(mockReplacement),
    } as unknown as ReturnType<typeof Replacement.findById>);

    const result = await PwaReportService.generateVoucherPDF(
      replacementId,
      entranteId,
    );

    expect(Buffer.isBuffer(result)).toBe(true);
    expect(mockLaunch).toHaveBeenCalledWith(
      expect.objectContaining({
        executablePath: "/usr/bin/chromium-test",
      }),
    );
    expect(mockSetContent).toHaveBeenCalledTimes(1);

    const html: string = mockSetContent.mock.calls[0][0];
    expect(html).not.toContain("LICENCIA_MEDICA");
    expect(html).not.toContain("Causal");
    expect(html).not.toContain("Juan");
    expect(html).not.toContain("Pérez");
    expect(html).not.toContain("11.111.111-1");
    expect(html).toContain("REP-2025-90AA");
    expect(mockBrowserClose).toHaveBeenCalledTimes(1);
  });

  it("generateVoucherPDF lanza AppError 403 cuando staffId no es entrante ni saliente (Anti-IDOR)", async () => {
    const mockReplacement = {
      _id: "507f1f77bcf86cd7994390aa",
      id_entrante: { _id: "507f1f77bcf86cd799439011" },
      id_saliente: { _id: "507f1f77bcf86cd799439022" },
      fecha_inicio: new Date("2026-03-10T12:00:00.000Z"),
      fecha_termino: new Date("2026-03-10T20:00:00.000Z"),
    };

    vi.mocked(Replacement.findById).mockReturnValue({
      populate: vi.fn().mockResolvedValue(mockReplacement),
    } as unknown as ReturnType<typeof Replacement.findById>);

    await expect(
      PwaReportService.generateVoucherPDF(
        "507f1f77bcf86cd7994390aa",
        "507f1f77bcf86cd799439099",
      ),
    ).rejects.toMatchObject({
      name: "AppError",
      status: 403,
    });
  });

  it("generateAdvancePDF escapa payloads XSS en datos del funcionario y lanza AppError 404 si no existe", async () => {
    const xssStaff = {
      _id: "507f1f77bcf86cd799439011",
      firstName: "<script>alert(1)</script>",
      lastName: 'O"Connor & <img src=x>',
      rut: "12.345.678-9",
      contractType: "HONORARIO",
    };

    vi.mocked(Staff.findById).mockReturnValueOnce({
      populate: vi.fn().mockResolvedValue(xssStaff),
    } as unknown as ReturnType<typeof Staff.findById>);

    await PwaReportService.generateAdvancePDF(xssStaff._id, 5, 2026);

    const html: string = mockSetContent.mock.calls[0][0];
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("O&quot;Connor &amp; &lt;img src=x&gt;");

    vi.mocked(Staff.findById).mockReturnValueOnce({
      populate: vi.fn().mockResolvedValue(null),
    } as unknown as ReturnType<typeof Staff.findById>);

    const err = await PwaReportService.generateAdvancePDF(
      xssStaff._id,
      5,
      2026,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(404);
  });

  it("generateCartolaPDF escapa payloads XSS en datos del funcionario", async () => {
    const xssStaff = {
      _id: "507f1f77bcf86cd799439011",
      firstName: "<script>alert(1)</script>",
      lastName: "Torres",
      rut: "12.345.678-9",
      contractType: "CONTRATA",
    };

    vi.mocked(Staff.findById).mockReturnValue({
      populate: vi.fn().mockResolvedValue(xssStaff),
    } as unknown as ReturnType<typeof Staff.findById>);

    await PwaReportService.generateCartolaPDF(xssStaff._id, 5, 2026);

    const html: string = mockSetContent.mock.calls[0][0];
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("cierra browser.close() en finally aunque page.pdf() rechace con error", async () => {
    const staff = {
      _id: "507f1f77bcf86cd799439011",
      firstName: "Ana",
      lastName: "Diaz",
      rut: "12.345.678-9",
      contractType: "PLANTA",
    };

    vi.mocked(Staff.findById).mockReturnValue({
      populate: vi.fn().mockResolvedValue(staff),
    } as unknown as ReturnType<typeof Staff.findById>);

    mockPdf.mockRejectedValueOnce(new Error("Protocol error: Target closed"));

    const buffer = await PwaReportService.generateAdvancePDF(staff._id, 5, 2026);

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.toString("utf-8")).toContain("%PDF-1.4");
    expect(mockBrowserClose).toHaveBeenCalledTimes(1);
  });
});
