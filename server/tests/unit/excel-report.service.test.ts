import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
} from "vitest";
import mongoose from "mongoose";
import { connect, closeDatabase, clearDatabase } from "../db-helper";
import {
  generateIndividualExcelReport,
  generateServiceExcelReport,
} from "../../services/excel-report.service";
import Staff from "../../models/staff.model";
import Role from "../../models/role.model";
import Position from "../../models/position.model";
import Service from "../../models/service.model";
import TurnType from "../../models/turn-type.model";
import { TurnSigla } from "../../models/turn-sigla.model";
import { TurnAssignmentModel } from "../../models/turn-assignment.model";
import Replacement from "../../models/replacement.model";
import Period from "../../models/period.model";
import ReportSnapshot from "../../models/report-snapshot.model";

describe("Excel Report Service", () => {
  beforeAll(async () => {
    await connect();
  }, 60000);

  afterAll(async () => {
    await closeDatabase();
  }, 30000);

  afterEach(async () => {
    await clearDatabase();
  });

  it("debería exportar la función generateIndividualExcelReport", () => {
    expect(typeof generateIndividualExcelReport).toBe("function");
  });

  it("debería exportar la función generateServiceExcelReport", () => {
    expect(typeof generateServiceExcelReport).toBe("function");
  });

  it("generateServiceExcelReport incluye funcionarios HONORARIO (sin TurnAssignment), excluye ANULADO y escribe nombre/apellido en columnas B y C", async () => {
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

    const planta = await Staff.create({
      firstName: "Bernardo",
      lastName: "Planta",
      rut: "11.111.111-1",
      email: "bernardo@hospital.cl",
      phone: "+56911111111",
      address: "Calle 1",
      city: "Osorno",
      birthDate: new Date("1990-01-01"),
      roleId: role._id,
      positionId: position._id,
      contractType: "PLANTA",
    });
    const honorario = await Staff.create({
      firstName: "Camila",
      lastName: "Honorario",
      rut: "22.222.222-2",
      email: "camila@hospital.cl",
      phone: "+56922222222",
      address: "Calle 2",
      city: "Osorno",
      birthDate: new Date("1992-01-01"),
      roleId: role._id,
      positionId: position._id,
      contractType: "HONORARIO",
    });

    await TurnAssignmentModel.create({
      staffId: planta._id,
      service: service._id,
      turn_type: turnType._id,
      start_date: new Date("2026-05-01T00:00:00.000Z"),
      end_date: new Date("2026-05-31T00:00:00.000Z"),
    });

    // Reemplazo válido para HONORARIO (12h)
    await Replacement.create({
      id_saliente: planta._id,
      rut_saliente: planta.rut,
      nombre_saliente: planta.firstName,
      apellido_saliente: planta.lastName,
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
      creado_por: planta._id,
    });

    // Reemplazo ANULADO para HONORARIO (no debe sumarse)
    await Replacement.create({
      id_saliente: planta._id,
      rut_saliente: planta.rut,
      nombre_saliente: planta.firstName,
      apellido_saliente: planta.lastName,
      motivo: "LICENCIA_MEDICA",
      id_entrante: honorario._id,
      rut_entrante: honorario.rut,
      nombre_entrante: honorario.firstName,
      apellido_entrante: honorario.lastName,
      tipo_turno: "L",
      turn_type_id: turnType._id,
      fecha_inicio: new Date("2026-05-11T00:00:00.000Z"),
      fecha_termino: new Date("2026-05-11T00:00:00.000Z"),
      servicio: service._id,
      status: "ANULADO",
      creado_por: planta._id,
    });

    const period = await Period.create({ month: 5, year: 2026, status: "CLOSED" });

    const workbook = await generateServiceExcelReport({
      month: 5,
      year: 2026,
      serviceId: service._id.toString(),
      period,
    });

    const sheet = workbook.worksheets[0];
    const rows: Array<{ rut: unknown; nombre: unknown; apellido: unknown; hours: unknown }> = [];
    for (let r = 9; r <= 12; r++) {
      const row = sheet.getRow(r);
      const rut = row.getCell(1).value;
      if (rut) {
        rows.push({
          rut,
          nombre: row.getCell(2).value,
          apellido: row.getCell(3).value,
          hours: row.getCell(8).value,
        });
      }
    }

    expect(rows).toHaveLength(2);
    const honorarioRow = rows.find((r) => r.rut === "22.222.222-2");
    expect(honorarioRow).toBeDefined();
    expect(honorarioRow?.nombre).toBe("Camila");
    expect(honorarioRow?.apellido).toBe("Honorario");
    expect(honorarioRow?.hours).toBe(12);
  });

  it("generateServiceExcelReport lanza 404 si el servicio no existe o no tiene registros en el período", async () => {
    const fakeServiceId = new mongoose.Types.ObjectId().toString();
    const period = await Period.create({ month: 6, year: 2026, status: "OPEN" });

    await expect(
      generateServiceExcelReport({ month: 6, year: 2026, serviceId: fakeServiceId, period }),
    ).rejects.toThrow("Servicio no encontrado");

    const emptyService = await Service.create({
      nombre: "Dermatología",
      codigo: "DER-01",
      activo: true,
    });

    await expect(
      generateServiceExcelReport({
        month: 6,
        year: 2026,
        serviceId: emptyService._id.toString(),
        period,
      }),
    ).rejects.toThrow("No se encontraron registros");
  });

  it("generateServiceExcelReport en período abierto incluye advertencia PARCIAL y genera snapshot en período cerrado reutilizable", async () => {
    const role = await Role.create({
      name: "Enfermera",
      code: "ENF",
      level: 2,
      hasSystemAccess: true,
      permissions: [],
    });
    const position = await Position.create({
      name: "Enfermero",
      position_code: "ENF-02",
      estamento: "PROFESIONAL",
    });
    const service = await Service.create({
      nombre: "UCI",
      codigo: "UCI-01",
      email: "uci@hospital.cl",
      activo: true,
    });
    const turnType = await TurnType.create({
      nombre: "Noche",
      secuencia: [
        { dia: 1, turno_entrada: "20:00", turno_salida: "08:00", es_libre: false, sigla: "N" },
        { dia: 2, turno_entrada: null, turno_salida: null, es_libre: true, sigla: "X" },
      ],
    });
    await TurnSigla.create({
      sigla: "N",
      nombre: "Noche",
      turno_entrada: "20:00",
      turno_salida: "08:00",
      color: "#111111",
      es_libre: false,
    });
    const staff = await Staff.create({
      firstName: "Diego",
      lastName: "Valdés",
      rut: "33.333.333-3",
      email: "diego@hospital.cl",
      phone: "+56933333333",
      address: "Calle 3",
      city: "Osorno",
      birthDate: new Date("1988-03-03"),
      roleId: role._id,
      positionId: position._id,
      contractType: "PLANTA",
    });
    await TurnAssignmentModel.create({
      staffId: staff._id,
      service: service._id,
      turn_type: turnType._id,
      start_date: new Date("2026-07-01T00:00:00.000Z"),
      end_date: new Date("2026-07-31T00:00:00.000Z"),
    });

    const openPeriod = await Period.create({ month: 7, year: 2026, status: "OPEN" });
    const openWb = await generateServiceExcelReport({
      month: 7,
      year: 2026,
      serviceId: service._id.toString(),
      period: openPeriod,
    });
    const openSheet = openWb.worksheets[0];
    expect(String(openSheet.getRow(1).getCell(10).value)).toContain("PARCIAL");
    const openValues: string[] = [];
    openSheet.eachRow((row) => openValues.push(String(row.getCell(1).value ?? "")));
    expect(openValues.some((v) => v.includes("período en curso"))).toBe(true);

    // Período cerrado: crea snapshot y luego lo reutiliza
    const closedPeriod = await Period.create({ month: 8, year: 2026, status: "CLOSED" });
    await TurnAssignmentModel.create({
      staffId: staff._id,
      service: service._id,
      turn_type: turnType._id,
      start_date: new Date("2026-08-01T00:00:00.000Z"),
      end_date: new Date("2026-08-31T00:00:00.000Z"),
    });
    await generateServiceExcelReport({
      month: 8,
      year: 2026,
      serviceId: service._id.toString(),
      period: closedPeriod,
    });
    const snapCount = await ReportSnapshot.countDocuments({ period_id: closedPeriod._id });
    expect(snapCount).toBe(1);

    const reusedWb = await generateServiceExcelReport({
      month: 8,
      year: 2026,
      serviceId: service._id.toString(),
      period: closedPeriod,
    });
    expect(String(reusedWb.worksheets[0].getRow(1).getCell(10).value)).toContain(
      "CARTOLA DE SERVICIOS",
    );
  });

  it("generateIndividualExcelReport genera cartola parcial y cerrada (creando y reutilizando snapshot)", async () => {
    const role = await Role.create({
      name: "TENS",
      code: "TENS_R",
      level: 1,
      hasSystemAccess: false,
      permissions: [],
    });
    const position = await Position.create({
      name: "TENS",
      position_code: "TENS-09",
      estamento: "TECNICO",
    });
    const service = await Service.create({
      nombre: "Pediatría",
      codigo: "PED-01",
      activo: true,
    });
    const turnType = await TurnType.create({
      nombre: "Mixto",
      secuencia: [
        { dia: 1, turno_entrada: "20:00", turno_salida: "08:00", es_libre: false, sigla: "N" },
        { dia: 2, turno_entrada: null, turno_salida: null, es_libre: true, sigla: "X" },
      ],
    });
    await TurnSigla.create({
      sigla: "N",
      nombre: "Noche",
      turno_entrada: "20:00",
      turno_salida: "08:00",
      color: "#222222",
      es_libre: false,
    });
    const staff = await Staff.create({
      firstName: "Elena",
      lastName: "Rojas",
      rut: "44.444.444-4",
      email: "elena@hospital.cl",
      phone: "+56944444444",
      address: "Calle 4",
      city: "Osorno",
      birthDate: new Date("1991-04-04"),
      roleId: role._id,
      positionId: position._id,
      contractType: "PLANTA",
    });
    await TurnAssignmentModel.create({
      staffId: staff._id,
      service: service._id,
      turn_type: turnType._id,
      start_date: new Date("2026-09-01T00:00:00.000Z"),
      end_date: new Date("2026-09-30T00:00:00.000Z"),
    });

    const openPeriod = await Period.create({ month: 9, year: 2026, status: "OPEN" });
    const openWb = await generateIndividualExcelReport(9, 2026, staff._id.toString(), openPeriod);
    const openSheet = openWb.worksheets[0];
    expect(String(openSheet.getRow(1).getCell(7).value)).toContain("CARTOLA PARCIAL DE TURNOS");
    expect(String(openSheet.getCell("B3").value)).toContain("Elena");

    const openValues: string[] = [];
    openSheet.eachRow((row) => openValues.push(String(row.getCell(1).value ?? "")));
    expect(openValues.some((v) => v.includes("período en curso"))).toBe(true);

    const closedPeriod = await Period.create({ month: 9, year: 2027, status: "CLOSED" });
    await TurnAssignmentModel.create({
      staffId: staff._id,
      service: service._id,
      turn_type: turnType._id,
      start_date: new Date("2027-09-01T00:00:00.000Z"),
      end_date: new Date("2027-09-30T00:00:00.000Z"),
    });
    const closedWb1 = await generateIndividualExcelReport(
      9,
      2027,
      staff._id.toString(),
      closedPeriod,
    );
    expect(String(closedWb1.worksheets[0].getRow(1).getCell(7).value)).toContain(
      "CARTOLA DE TURNOS",
    );
    expect(
      await ReportSnapshot.countDocuments({ staffId: staff._id, period_id: closedPeriod._id }),
    ).toBe(1);

    // Reutiliza snapshot existente
    const closedWb2 = await generateIndividualExcelReport(
      9,
      2027,
      staff._id.toString(),
      closedPeriod,
    );
    expect(closedWb2.worksheets[0].getCell("B3").value).toBeTruthy();
  });
});
