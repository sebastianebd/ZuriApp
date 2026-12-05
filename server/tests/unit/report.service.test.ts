import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { connect, closeDatabase, clearDatabase } from "../db-helper";
import {
  calculateDayNightMetrics,
  getMonthlyReport,
  getMonthlySummaryWithSnapshot,
} from "../../services/report.service";
import profileService from "../../services/profile.service";
import Staff from "../../models/staff.model";
import Role from "../../models/role.model";
import Position from "../../models/position.model";
import Service from "../../models/service.model";
import TurnType from "../../models/turn-type.model";
import { TurnSigla } from "../../models/turn-sigla.model";
import Replacement from "../../models/replacement.model";
import Period from "../../models/period.model";
import ReportSnapshot from "../../models/report-snapshot.model";

describe("Report Service - Unit Tests (Payroll Engine)", () => {
  describe("calculateDayNightMetrics", () => {
    it("debería retornar 0 si no hay entry o exit", () => {
      const result = calculateDayNightMetrics();
      expect(result).toEqual({ totalHours: 0, dayHours: 0, nightHours: 0 });
    });

    it("debería calcular correctamente un turno diurno estándar (08:00 - 17:00)", () => {
      const result = calculateDayNightMetrics("08:00", "17:00");
      expect(result).toEqual({ totalHours: 9, dayHours: 9, nightHours: 0 });
    });

    it("debería calcular correctamente un turno nocturno estándar (20:00 - 08:00)", () => {
      const result = calculateDayNightMetrics("20:00", "08:00");
      expect(result).toEqual({ totalHours: 12, dayHours: 0, nightHours: 12 });
    });

    it("debería calcular correctamente un turno mixto que cruza de día a noche (15:00 - 23:00)", () => {
      const result = calculateDayNightMetrics("15:00", "23:00");
      // Day: 15:00 - 20:00 = 5h
      // Night: 20:00 - 23:00 = 3h
      expect(result).toEqual({ totalHours: 8, dayHours: 5, nightHours: 3 });
    });

    it("debería calcular correctamente un turno mixto que cruza medianoche (22:00 - 06:00)", () => {
      const result = calculateDayNightMetrics("22:00", "06:00");
      // Day: 0 (22-06 is purely night, 20:00 to 08:00 is night)
      expect(result).toEqual({ totalHours: 8, dayHours: 0, nightHours: 8 });
    });
    
    it("debería calcular un turno largo 24 horas (08:00 - 08:00)", () => {
      const result = calculateDayNightMetrics("08:00", "08:00");
      // 08:00 a 08:00 son 24 horas
      expect(result).toEqual({ totalHours: 24, dayHours: 12, nightHours: 12 });
    });
  });
});

describe("Report Service & Profile Service - Integridad de Datos (G-07)", () => {
  beforeAll(async () => {
    await connect();
  }, 60000);

  afterAll(async () => {
    await closeDatabase();
  }, 30000);

  afterEach(async () => {
    await clearDatabase();
  });

  async function seedReportFixtures() {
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
      nombre: "Urgencias",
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
    const entrante = await Staff.create({
      firstName: "Ana",
      lastName: "Silva",
      rut: "22.222.222-2",
      email: "ana@hospital.cl",
      phone: "+56922222222",
      address: "Calle 2",
      city: "Osorno",
      birthDate: new Date("1992-01-01"),
      roleId: role._id,
      positionId: position._id,
      contractType: "HONORARIO",
    });
    return { service, turnType, saliente, entrante };
  }

  it("getMonthlyReport excluye reemplazos ANULADO, CANCELADO y RECHAZADO", async () => {
    const { service, turnType, saliente, entrante } = await seedReportFixtures();

    // 1 reemplazo válido (12h)
    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "LICENCIA_MEDICA",
      id_entrante: entrante._id,
      rut_entrante: entrante.rut,
      nombre_entrante: entrante.firstName,
      apellido_entrante: entrante.lastName,
      tipo_turno: "L",
      turn_type_id: turnType._id,
      fecha_inicio: new Date("2026-05-10T00:00:00.000Z"),
      fecha_termino: new Date("2026-05-10T00:00:00.000Z"),
      servicio: service._id,
      status: "CONFIRMADO",
      creado_por: saliente._id,
    });

    // 3 reemplazos excluidos (ANULADO, CANCELADO, RECHAZADO)
    for (const [idx, status] of ["ANULADO", "CANCELADO", "RECHAZADO"].entries()) {
      await Replacement.create({
        id_saliente: saliente._id,
        rut_saliente: saliente.rut,
        nombre_saliente: saliente.firstName,
        apellido_saliente: saliente.lastName,
        motivo: "LICENCIA_MEDICA",
        id_entrante: entrante._id,
        rut_entrante: entrante.rut,
        nombre_entrante: entrante.firstName,
        apellido_entrante: entrante.lastName,
        tipo_turno: "L",
        turn_type_id: turnType._id,
        fecha_inicio: new Date(`2026-05-${12 + idx}T00:00:00.000Z`),
        fecha_termino: new Date(`2026-05-${12 + idx}T00:00:00.000Z`),
        servicio: service._id,
        status,
        creado_por: saliente._id,
      });
    }

    const report = await getMonthlyReport({
      month: 5,
      year: 2026,
      staffId: entrante._id.toString(),
    });

    expect(report.totals.hours).toBe(12);
    expect(report.totals.daysWorked).toBe(1);
  });

  it("getMonthlySummaryWithSnapshot consulta y persiste ReportSnapshot por staffId", async () => {
    const { service, turnType, saliente, entrante } = await seedReportFixtures();

    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "LICENCIA_MEDICA",
      id_entrante: entrante._id,
      rut_entrante: entrante.rut,
      nombre_entrante: entrante.firstName,
      apellido_entrante: entrante.lastName,
      tipo_turno: "L",
      turn_type_id: turnType._id,
      fecha_inicio: new Date("2026-05-10T00:00:00.000Z"),
      fecha_termino: new Date("2026-05-10T00:00:00.000Z"),
      servicio: service._id,
      status: "CONFIRMADO",
      creado_por: saliente._id,
    });

    const period = await Period.create({ month: 5, year: 2026, status: "CLOSED" });

    const firstCall = await getMonthlySummaryWithSnapshot(5, 2026, entrante._id.toString());
    expect((firstCall as any)._fromSnapshot).toBe(false);

    const savedSnapshot = await ReportSnapshot.findOne({
      staffId: entrante._id,
      period_id: period._id,
    });
    expect(savedSnapshot).not.toBeNull();

    const secondCall = await getMonthlySummaryWithSnapshot(5, 2026, entrante._id.toString());
    expect((secondCall as any)._fromSnapshot).toBe(true);
  });

  it("profileService.getStaffReplacementStats y getStaffServiceStats excluyen ANULADO", async () => {
    const { service, turnType, saliente, entrante } = await seedReportFixtures();

    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "LICENCIA_MEDICA",
      id_entrante: entrante._id,
      rut_entrante: entrante.rut,
      nombre_entrante: entrante.firstName,
      apellido_entrante: entrante.lastName,
      tipo_turno: "L",
      turn_type_id: turnType._id,
      fecha_inicio: new Date("2026-05-10T00:00:00.000Z"),
      fecha_termino: new Date("2026-05-10T00:00:00.000Z"),
      servicio: service._id,
      status: "CONFIRMADO",
      creado_por: saliente._id,
    });

    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "LICENCIA_MEDICA",
      id_entrante: entrante._id,
      rut_entrante: entrante.rut,
      nombre_entrante: entrante.firstName,
      apellido_entrante: entrante.lastName,
      tipo_turno: "L",
      turn_type_id: turnType._id,
      fecha_inicio: new Date("2026-05-11T00:00:00.000Z"),
      fecha_termino: new Date("2026-05-11T00:00:00.000Z"),
      servicio: service._id,
      status: "ANULADO",
      creado_por: saliente._id,
    });

    const stats = await profileService.getStaffReplacementStats(saliente._id.toString());
    const serviceStats = await profileService.getStaffServiceStats(saliente._id.toString());

    expect(stats.total).toBe(1);
    expect(stats.monthly).toBe(1);
    expect(serviceStats).toHaveLength(1);
    expect(serviceStats[0].cantidad).toBe(1);
  });
});
