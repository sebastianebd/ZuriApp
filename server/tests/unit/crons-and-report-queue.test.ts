import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  afterEach,
} from "vitest";
import mongoose from "mongoose";
import cron from "node-cron";
import { connect, closeDatabase, clearDatabase } from "../db-helper";
import env from "../../config/env.config";
import socketService from "../../services/socket.service";
import * as redisConfig from "../../config/redis.config";
import * as s3Client from "../../config/s3.client";
import Replacement from "../../models/replacement.model";
import Staff from "../../models/staff.model";
import Role from "../../models/role.model";
import Position from "../../models/position.model";
import Service from "../../models/service.model";
import TurnType from "../../models/turn-type.model";
import { TurnSigla } from "../../models/turn-sigla.model";
import Period from "../../models/period.model";
import ReportSnapshot from "../../models/report-snapshot.model";

vi.unmock("../../queues/report.queue");

const mocks = vi.hoisted(() => {
  const state = {
    capturedWorkerProcessor: undefined as
      | ((job: any) => Promise<void>)
      | undefined,
    capturedHtml: "",
  };
  const workerCtorSpy = vi.fn(function (
    this: unknown,
    _name: string,
    processor: (job: any) => Promise<void>,
  ) {
    state.capturedWorkerProcessor = processor;
    return { on: vi.fn() };
  });
  const puppeteerCloseSpy = vi.fn().mockResolvedValue(undefined);
  const puppeteerPdfSpy = vi.fn().mockResolvedValue(Buffer.from("%PDF-1.4"));
  const puppeteerSetContentSpy = vi.fn().mockImplementation(async (html: string) => {
    state.capturedHtml = html;
  });
  return {
    state,
    workerCtorSpy,
    puppeteerCloseSpy,
    puppeteerPdfSpy,
    puppeteerSetContentSpy,
  };
});

vi.mock("bullmq", () => ({
  Queue: class {
    add = vi.fn();
  },
  Worker: mocks.workerCtorSpy,
}));

vi.mock("puppeteer", () => {
  const launch = vi.fn().mockResolvedValue({
    newPage: vi.fn().mockResolvedValue({
      setContent: mocks.puppeteerSetContentSpy,
      pdf: mocks.puppeteerPdfSpy,
    }),
    close: mocks.puppeteerCloseSpy,
  });
  return {
    launch,
    default: { launch },
  };
});

import {
  reportClosureQueue,
  setupReportClosureWorker,
  generateServicePDF,
} from "../../queues/report.queue";
import { registerAlertsCron } from "../../jobs/alerts.cron";
import { registerReplacementCron } from "../../jobs/replacement.cron";
import { registerReportClosureCron } from "../../jobs/report-closure.cron";

describe("Crons (Chile/isTest) y Worker de Cierre Mensual (G-07)", () => {
  beforeAll(async () => {
    await connect();
  }, 60000);

  afterAll(async () => {
    await closeDatabase();
  }, 30000);

  afterEach(async () => {
    await clearDatabase();
    vi.restoreAllMocks();
    mocks.state.capturedWorkerProcessor = undefined;
    mocks.state.capturedHtml = "";
    mocks.workerCtorSpy.mockClear();
    mocks.puppeteerCloseSpy.mockClear();
    mocks.puppeteerPdfSpy.mockReset().mockResolvedValue(Buffer.from("%PDF-1.4"));
    mocks.puppeteerSetContentSpy.mockClear();
  });

  async function seedBaseEntities() {
    const role = await Role.create({
      name: "Técnico",
      code: "TEC",
      level: 1,
      hasSystemAccess: true,
      permissions: ["*"],
    });
    const position = await Position.create({
      name: "TENS",
      position_code: "TENS-01",
      estamento: "TECNICO",
    });
    const service = await Service.create({
      nombre: "Urgencias <script>alert(1)</script>",
      sigla: "URG",
      codigo: "URG-01",
      activo: true,
    });
    const turnType = await TurnType.create({
      nombre: "Largo",
      secuencia: [
        { dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" },
      ],
    });
    await TurnSigla.create({
      sigla: "L",
      nombre: "Largo",
      turno_entrada: "08:00",
      turno_salida: "20:00",
      color: "#0000FF",
      es_libre: false,
    });
    const saliente = await Staff.create({
      firstName: "Carlos",
      lastName: "Pérez",
      rut: "11.111.111-1",
      email: "carlos@hospital.cl",
      phone: "+56911111111",
      address: "Calle 1",
      city: "Osorno",
      birthDate: new Date("1990-01-01"),
      roleId: role._id,
      positionId: position._id,
      contractType: "PLANTA",
    });
    const honorario = await Staff.create({
      firstName: "<img src=x onerror=alert(1)>",
      lastName: "Honorario",
      rut: "22.222.222-2",
      email: "honorario@hospital.cl",
      phone: "+56922222222",
      address: "Calle 2",
      city: "Osorno",
      birthDate: new Date("1992-01-01"),
      roleId: role._id,
      positionId: position._id,
      contractType: "HONORARIO",
    });
    return { role, position, service, turnType, saliente, honorario };
  }

  it("no registra cronjobs ni arranca Worker cuando env.isTest === true", async () => {
    const scheduleSpy = vi.spyOn(cron, "schedule");

    const worker = setupReportClosureWorker();
    expect(worker).toBeNull();

    registerAlertsCron();
    registerReplacementCron();
    registerReportClosureCron();
    await import("../../app");

    expect(scheduleSpy).not.toHaveBeenCalled();
    expect(mocks.workerCtorSpy).not.toHaveBeenCalled();
  }, 15000);

  it("los 3 crons pasan { timezone: 'America/Santiago' } cuando env.isTest === false", () => {
    vi.spyOn(env, "isTest", "get").mockReturnValue(false);
    const scheduleSpy = vi.spyOn(cron, "schedule").mockImplementation(() => ({} as any));

    registerAlertsCron();
    registerReplacementCron();
    registerReportClosureCron();

    expect(scheduleSpy).toHaveBeenCalledTimes(3);
    for (const call of scheduleSpy.mock.calls) {
      expect(call[2]).toEqual(
        expect.objectContaining({ timezone: "America/Santiago" }),
      );
    }
  });

  it("replacement.cron.ts transiciona EN CURSO con corte_anticipado: true a INTERRUMPIDO, emite por socketService e invalida caché Redis", async () => {
    vi.spyOn(env, "isTest", "get").mockReturnValue(false);
    let capturedCallback: (() => Promise<void>) | undefined;
    vi.spyOn(cron, "schedule").mockImplementation((_expr, cb) => {
      capturedCallback = cb as () => Promise<void>;
      return {} as any;
    });
    const emitReplacementsUpdatedSpy = vi
      .spyOn(socketService, "emitReplacementsUpdated")
      .mockImplementation(() => {});
    const delPatternSpy = vi
      .spyOn(redisConfig, "delPattern")
      .mockResolvedValue(undefined);

    const { service, turnType, saliente, honorario } = await seedBaseEntities();

    const pastStart = new Date("2020-01-01T00:00:00.000Z");
    const pastEnd = new Date("2020-01-05T00:00:00.000Z");

    const interruptedRep = await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "LICENCIA_MEDICA",
      id_entrante: honorario._id,
      rut_entrante: honorario.rut,
      nombre_entrante: honorario.firstName,
      apellido_entrante: honorario.lastName,
      tipo_turno: "L",
      turn_type_id: turnType._id,
      fecha_inicio: pastStart,
      fecha_termino: pastEnd,
      servicio: service._id,
      status: "EN CURSO",
      corte_anticipado: true,
      creado_por: saliente._id,
    });

    const normalRep = await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "FERIADO_LEGAL",
      id_entrante: honorario._id,
      rut_entrante: honorario.rut,
      nombre_entrante: honorario.firstName,
      apellido_entrante: honorario.lastName,
      tipo_turno: "L",
      turn_type_id: turnType._id,
      fecha_inicio: pastStart,
      fecha_termino: pastEnd,
      servicio: service._id,
      status: "EN CURSO",
      corte_anticipado: false,
      creado_por: saliente._id,
    });

    registerReplacementCron();
    expect(capturedCallback).toBeDefined();
    await capturedCallback!();

    const updatedInterrupted = await Replacement.findById(interruptedRep._id);
    const updatedNormal = await Replacement.findById(normalRep._id);

    expect(updatedInterrupted?.status).toBe("INTERRUMPIDO");
    expect(updatedNormal?.status).toBe("FINALIZADO");
    expect(emitReplacementsUpdatedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ count: 2 }),
    );
    expect(delPatternSpy).toHaveBeenCalledWith("replacements:*");
    expect(delPatternSpy).toHaveBeenCalledWith("kpi:service:*");
  });

  it("report-closure.cron.ts encola con jobId determinista monthly-closure-YYYY-MM", async () => {
    vi.spyOn(env, "isTest", "get").mockReturnValue(false);
    let capturedCallback: (() => Promise<void>) | undefined;
    vi.spyOn(cron, "schedule").mockImplementation((_expr, cb) => {
      capturedCallback = cb as () => Promise<void>;
      return {} as any;
    });
    const addSpy = vi
      .spyOn(reportClosureQueue, "add")
      .mockResolvedValue({ id: "monthly-closure-mock" } as any);

    registerReportClosureCron();
    expect(capturedCallback).toBeDefined();
    await capturedCallback!();

    expect(addSpy).toHaveBeenCalledWith(
      "monthly-closure",
      expect.objectContaining({
        month: expect.any(Number),
        year: expect.any(Number),
      }),
      expect.objectContaining({
        jobId: expect.stringMatching(/^monthly-closure-\d{4}-\d{2}$/),
      }),
    );
  });

  it("generateServicePDF escapa HTML peligroso, lee u.staff y ejecuta browser.close() en finally si page.pdf falla", async () => {
    mocks.puppeteerPdfSpy.mockRejectedValueOnce(new Error("Puppeteer PDF crash"));

    await expect(
      generateServicePDF(
        new mongoose.Types.ObjectId().toString(),
        "Urgencias <img src=x onerror=alert(1)>",
        5,
        2026,
        [
          {
            staff: {
              rut: "12.345.678-9",
              nombre: "<script>alert(1)</script>",
              apellido: "Pérez",
              cargo: "TENS",
            },
            totals: { hours: 12, dayHours: 12, nightHours: 0 },
          },
        ],
      ),
    ).rejects.toThrow("Puppeteer PDF crash");

    expect(mocks.puppeteerCloseSpy).toHaveBeenCalledTimes(1);
    expect(mocks.state.capturedHtml).not.toContain("<script>alert(1)</script>");
    expect(mocks.state.capturedHtml).not.toContain("<img src=x onerror=alert(1)>");
    expect(mocks.state.capturedHtml).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(mocks.state.capturedHtml).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(mocks.state.capturedHtml).toContain("12.345.678-9");
  });

  it("worker de cierre mensual incluye personal HONORARIO desde Replacement (excluyendo ANULADO) y persiste ReportSnapshot atómicamente por staffId", async () => {
    vi.spyOn(env, "isTest", "get").mockReturnValue(false);
    const uploadToS3Spy = vi
      .spyOn(s3Client, "uploadToS3")
      .mockResolvedValue(undefined);

    const { service, turnType, saliente, honorario } = await seedBaseEntities();

    // Reemplazo válido en Mayo 2026
    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "LICENCIA_MEDICA",
      id_entrante: honorario._id,
      rut_entrante: honorario.rut,
      nombre_entrante: honorario.firstName,
      apellido_entrante: honorario.lastName,
      tipo_turno: "L",
      turn_type_id: turnType._id,
      fecha_inicio: new Date("2026-05-10T00:00:00.000Z"),
      fecha_termino: new Date("2026-05-10T00:00:00.000Z"),
      servicio: service._id,
      status: "CONFIRMADO",
      creado_por: saliente._id,
    });

    // Reemplazo ANULADO (no debe contar ni incluir a otro staff anulado)
    const anuladoStaff = await Staff.create({
      firstName: "Anulado",
      lastName: "Test",
      rut: "33.333.333-3",
      email: "anulado@hospital.cl",
      phone: "+56933333333",
      address: "Calle 3",
      city: "Osorno",
      birthDate: new Date("1993-01-01"),
      roleId: saliente.roleId,
      positionId: saliente.positionId,
      contractType: "HONORARIO",
    });
    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "LICENCIA_MEDICA",
      id_entrante: anuladoStaff._id,
      rut_entrante: anuladoStaff.rut,
      nombre_entrante: anuladoStaff.firstName,
      apellido_entrante: anuladoStaff.lastName,
      tipo_turno: "L",
      turn_type_id: turnType._id,
      fecha_inicio: new Date("2026-05-12T00:00:00.000Z"),
      fecha_termino: new Date("2026-05-12T00:00:00.000Z"),
      servicio: service._id,
      status: "ANULADO",
      creado_por: saliente._id,
    });

    setupReportClosureWorker();
    expect(mocks.state.capturedWorkerProcessor).toBeDefined();

    await mocks.state.capturedWorkerProcessor!({
      id: "monthly-closure-2026-05",
      data: { month: 5, year: 2026 },
      updateProgress: vi.fn().mockResolvedValue(undefined),
    });

    const period = await Period.findOne({ month: 5, year: 2026 });
    expect(period?.status).toBe("CLOSED");
    expect(uploadToS3Spy).toHaveBeenCalledTimes(1);

    const honorarioSnapshot = await ReportSnapshot.findOne({
      staffId: honorario._id,
      period_id: period!._id,
    });
    expect(honorarioSnapshot).not.toBeNull();

    const anuladoSnapshot = await ReportSnapshot.findOne({
      staffId: anuladoStaff._id,
      period_id: period!._id,
    });
    expect(anuladoSnapshot).toBeNull();
  });
});
