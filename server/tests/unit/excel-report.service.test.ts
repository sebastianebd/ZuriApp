import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
} from "vitest";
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
});
