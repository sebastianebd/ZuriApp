import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../../app";
import calendarController from "../../controllers/calendar.controller";
import calendarService from "../../services/calendar.service";
import replacementService from "../../services/replacement.service";
import { Request, Response } from "express";

vi.mock("../../services/replacement.service");

describe("Calendar Controller, Service & Routes", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  const originalApiUrl = process.env.API_URL;
  const originalBackendUrl = process.env.BACKEND_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.API_URL = "https://api.zuriapp.cl";
    delete process.env.BACKEND_URL;
    req = {
      params: { id: "507f1f77bcf86cd799439011" },
      get: vi.fn().mockReturnValue("evil.attacker.com"),
    };
    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      setHeader: vi.fn(),
      send: vi.fn(),
    };
  });

  afterEach(() => {
    if (originalApiUrl === undefined) delete process.env.API_URL;
    else process.env.API_URL = originalApiUrl;

    if (originalBackendUrl === undefined) delete process.env.BACKEND_URL;
    else process.env.BACKEND_URL = originalBackendUrl;
  });

  it("debería generar contenido ICS válido sin datos del saliente ni motivo", async () => {
    const validId = "507f1f77bcf86cd799439011";
    const mockReplacement = {
      _id: validId,
      fecha_inicio: new Date("2023-10-01T08:00:00Z"),
      fecha_termino: new Date("2023-10-01T20:00:00Z"),
      servicio: "UCI",
      tipo_turno: "Largo",
      nombre_saliente: "Juan",
      apellido_saliente: "Perez",
      motivo: "LICENCIA_MEDICA",
    };

    vi.mocked(replacementService.obtenerPorId).mockResolvedValue(
      mockReplacement as never,
    );

    await calendarController.downloadIcs(req as Request, res as Response);

    expect(res.setHeader).toHaveBeenCalledWith(
      "Content-Type",
      "text/calendar; charset=utf-8",
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      "Content-Disposition",
      `attachment; filename="reemplazo-${validId}.ics"`,
    );

    const sendCall = vi.mocked(res.send as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    expect(sendCall).toContain("BEGIN:VCALENDAR");
    expect(sendCall).toContain("SUMMARY:Reemplazo: UCI (Largo)");
    expect(sendCall).toContain("DTSTART:20231001T080000Z");
    expect(sendCall).toContain("DTEND:20231001T200000Z");
    // Privacidad PWA: no exponer saliente ni motivo
    expect(sendCall).not.toContain("Juan");
    expect(sendCall).not.toContain("Perez");
    expect(sendCall).not.toContain("Reemplazas a");
    expect(sendCall).not.toContain("LICENCIA_MEDICA");
  });

  it("debería retornar 404 si el reemplazo no existe en downloadIcs", async () => {
    vi.mocked(replacementService.obtenerPorId).mockResolvedValue(null as never);

    await calendarController.downloadIcs(req as Request, res as Response);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({
      message: "Reemplazo no encontrado",
    });
  });

  it("generateEventHtml escapa XSS en servicio/tipo_turno, omite saliente e ignora Host header arbitrario", async () => {
    const validId = "507f1f77bcf86cd799439011";
    const mockReplacement = {
      _id: validId,
      fecha_inicio: new Date("2026-05-01T12:00:00Z"),
      fecha_termino: new Date("2026-05-02T00:00:00Z"),
      servicio: '<script>alert("xss")</script> UCI',
      tipo_turno: '<b>Largo</b> & "Extra"',
      nombre_saliente: "Juan",
      apellido_saliente: "Perez",
      motivo: "LICENCIA_MEDICA",
    };

    vi.mocked(replacementService.obtenerPorId).mockResolvedValue(
      mockReplacement as never,
    );

    const html = await calendarService.generateEventHtml(
      validId,
      "evil.attacker.com",
    );

    expect(html).not.toBeNull();
    // Sin datos del saliente ni motivo
    expect(html).not.toContain("Juan");
    expect(html).not.toContain("Perez");
    expect(html).not.toContain("Reemplazas a");
    expect(html).not.toContain("LICENCIA_MEDICA");
    // XSS escapado
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; UCI");
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).toContain("&lt;b&gt;Largo&lt;/b&gt; &amp; &quot;Extra&quot;");
    // Host derivado exclusivamente de env.API_URL (nunca evil.attacker.com)
    expect(html).toContain(`webcal://api.zuriapp.cl/api/calendar/ics/${validId}`);
    expect(html).not.toContain("evil.attacker.com");
  });

  it("HTTP GET /api/calendar/ics/:id y /view/:id retornan 400 para :id inválido (validateObjectId)", async () => {
    const icsRes = await request(app).get("/api/calendar/ics/not-an-object-id");
    expect(icsRes.status).toBe(400);
    expect(icsRes.body).toEqual({
      success: false,
      message: "Parámetro 'id' no es un ID válido",
    });

    const viewRes = await request(app).get("/api/calendar/view/not-an-object-id");
    expect(viewRes.status).toBe(400);
    expect(viewRes.body).toEqual({
      success: false,
      message: "Parámetro 'id' no es un ID válido",
    });
  });

  it("HTTP GET /api/calendar/view/:id ignora header Host malicioso y responde HTML seguro", async () => {
    const validId = "507f1f77bcf86cd799439011";
    vi.mocked(replacementService.obtenerPorId).mockResolvedValue({
      _id: validId,
      fecha_inicio: new Date("2026-05-01T12:00:00Z"),
      fecha_termino: new Date("2026-05-02T00:00:00Z"),
      servicio: "<script>alert(1)</script>",
      tipo_turno: "Noche",
      nombre_saliente: "Juan",
      apellido_saliente: "Pérez",
      motivo: "LICENCIA_MEDICA",
    } as never);

    const viewRes = await request(app)
      .get(`/api/calendar/view/${validId}`)
      .set("Host", "evil.attacker.com");

    expect(viewRes.status).toBe(200);
    expect(viewRes.text).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(viewRes.text).not.toContain("<script>alert(1)</script>");
    expect(viewRes.text).toContain(`webcal://api.zuriapp.cl/api/calendar/ics/${validId}`);
    expect(viewRes.text).not.toContain("evil.attacker.com");
    expect(viewRes.text).not.toContain("Juan");
    expect(viewRes.text).not.toContain("Pérez");
    expect(viewRes.text).not.toContain("LICENCIA_MEDICA");
  });
});
