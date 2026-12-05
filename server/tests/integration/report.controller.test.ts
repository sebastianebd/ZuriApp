import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  afterEach,
} from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { connect, closeDatabase, clearDatabase } from "../db-helper";
import Service from "../../models/service.model";
import Period from "../../models/period.model";
import * as s3Client from "../../config/s3.client";

const mockAuthState = {
  staffId: new mongoose.Types.ObjectId(),
  level: 50,
  code: "JEFE_SERVICIO",
};

vi.mock("../../middleware/authentication.middleware", () => ({
  default: (req: any, _res: any, next: any) => {
    req.staff = {
      _id: mockAuthState.staffId,
      firstName: "Usuario",
      lastName: "Test",
      roleId: { level: mockAuthState.level, code: mockAuthState.code },
    };
    req.account = {
      id: new mongoose.Types.ObjectId().toString(),
      name: "Usuario Test",
    };
    next();
  },
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));

import app from "../../app";

describe("Report Controller - Integration (G-07)", () => {
  beforeAll(async () => {
    await connect();
  }, 60000);

  afterAll(async () => {
    await closeDatabase();
  }, 30000);

  afterEach(async () => {
    await clearDatabase();
    vi.restoreAllMocks();
    mockAuthState.staffId = new mongoose.Types.ObjectId();
    mockAuthState.level = 50;
    mockAuthState.code = "JEFE_SERVICIO";
  });

  it("GET /api/reports/service/pdf rechaza con 400 ante serviceId inválido (Zod)", async () => {
    const res = await request(app).get(
      "/api/reports/service/pdf?serviceId=not-an-objectid&month=5&year=2026",
    );

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBeUndefined();
  });

  it("GET /api/reports/service/pdf rechaza con 403 si usuario no-admin no es jefatura del servicio, sin invocar getSignedDownloadUrl", async () => {
    const s3Spy = vi.spyOn(s3Client, "getSignedDownloadUrl");
    const otherLeaderId = new mongoose.Types.ObjectId();

    const serviceB = await Service.create({
      nombre: "Servicio B",
      sigla: "SRB",
      codigo: "SRB-01",
      activo: true,
      jefe_servicio: otherLeaderId,
    });

    await Period.create({
      month: 5,
      year: 2026,
      status: "CLOSED",
      pdfUrls: new Map([[serviceB._id.toString(), "reportes/2026/05/srb.pdf"]]),
    });

    const res = await request(app).get(
      `/api/reports/service/pdf?serviceId=${serviceB._id.toString()}&month=5&year=2026`,
    );

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBeUndefined();
    expect(s3Spy).not.toHaveBeenCalled();
  });

  it("GET /api/reports/service/pdf responde 200 { signedUrl } para jefatura autorizada del servicio", async () => {
    const s3Spy = vi
      .spyOn(s3Client, "getSignedDownloadUrl")
      .mockResolvedValue("https://s3.local/signed-pdf");

    const serviceB = await Service.create({
      nombre: "Servicio B",
      sigla: "SRB",
      codigo: "SRB-01",
      activo: true,
      coordinadores: [mockAuthState.staffId],
    });

    await Period.create({
      month: 5,
      year: 2026,
      status: "CLOSED",
      pdfUrls: new Map([[serviceB._id.toString(), "reportes/2026/05/srb.pdf"]]),
    });

    const res = await request(app).get(
      `/api/reports/service/pdf?serviceId=${serviceB._id.toString()}&month=5&year=2026`,
    );

    expect(res.status).toBe(200);
    expect(res.body.signedUrl).toBe("https://s3.local/signed-pdf");
    expect(s3Spy).toHaveBeenCalledWith("reportes/2026/05/srb.pdf", 300);
  });

  it("GET /api/reports/service/pdf responde 200 { signedUrl } para Admin global", async () => {
    mockAuthState.level = 100;
    mockAuthState.code = "ADMIN";

    const s3Spy = vi
      .spyOn(s3Client, "getSignedDownloadUrl")
      .mockResolvedValue("https://s3.local/admin-pdf");

    const serviceB = await Service.create({
      nombre: "Servicio B",
      sigla: "SRB",
      codigo: "SRB-01",
      activo: true,
      jefe_servicio: new mongoose.Types.ObjectId(),
    });

    await Period.create({
      month: 5,
      year: 2026,
      status: "CLOSED",
      pdfUrls: new Map([[serviceB._id.toString(), "reportes/2026/05/srb.pdf"]]),
    });

    const res = await request(app).get(
      `/api/reports/service/pdf?serviceId=${serviceB._id.toString()}&month=5&year=2026`,
    );

    expect(res.status).toBe(200);
    expect(res.body.signedUrl).toBe("https://s3.local/admin-pdf");
    expect(s3Spy).toHaveBeenCalledTimes(1);
  });

  it("endpoints /api/reports validan query params con Zod y no filtran { error } crudo", async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();

    const badSummary = await request(app).get(
      `/api/reports/summary?month=13&year=2026&userId=${fakeId}`,
    );
    expect(badSummary.status).toBe(400);
    expect(badSummary.body.error).toBeUndefined();

    const notFoundSummary = await request(app).get(
      `/api/reports/summary?month=5&year=2026&userId=${fakeId}`,
    );
    expect(notFoundSummary.status).toBe(404);
    expect(notFoundSummary.body.error).toBeUndefined();
    expect(notFoundSummary.body.success).toBe(false);

    const badExcel = await request(app).get(
      `/api/reports/export/excel?month=5&year=2019&serviceId=${fakeId}`,
    );
    expect(badExcel.status).toBe(400);
    expect(badExcel.body.error).toBeUndefined();

    const badIndividual = await request(app).get(
      `/api/reports/export/excel/individual?month=5&year=2026&userId=invalid`,
    );
    expect(badIndividual.status).toBe(400);
    expect(badIndividual.body.error).toBeUndefined();
  });
});
