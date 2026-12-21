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
import { connect, closeDatabase, clearDatabase } from "./db-helper";
import Staff from "../models/staff.model";
import Role from "../models/role.model";
import Position from "../models/position.model";
import Service from "../models/service.model";
import TurnType from "../models/turn-type.model";
import TurnAssignment from "../models/turn-assignment.model";
import Replacement from "../models/replacement.model";
import redis from "../config/redis.config";
import notificationService from "../services/notification.service";
import { runDailyShiftReminders } from "../jobs/notification-daily.cron";

describe("notification-daily.cron - Integration", () => {
  const originalEnv = { ...process.env };
  const redisStore = new Map<string, string>();

  let roleId: mongoose.Types.ObjectId;
  let positionId: mongoose.Types.ObjectId;
  let serviceId: mongoose.Types.ObjectId;
  let creatorId: mongoose.Types.ObjectId;

  const createStaff = async (overrides: Record<string, unknown> = {}) => {
    const suffix = new mongoose.Types.ObjectId().toString().slice(-6);
    return Staff.create({
      rut: `14.${suffix.slice(0, 3)}.${suffix.slice(3)}-5`,
      firstName: "Nombre",
      lastName: "Apellido",
      birthDate: new Date("1990-01-10"),
      address: "Calle Hospital 100",
      phone: "+56912345678",
      email: `staff.${suffix}@hospital.cl`,
      city: "Santiago",
      contractType: "PLANTA",
      isActive: true,
      isDeleted: false,
      roleId,
      positionId,
      pushSubscriptions: [
        {
          endpoint: `https://fcm.googleapis.com/fcm/send/token-${suffix}`,
          keys: { p256dh: "p256dh-test", auth: "auth-test" },
          createdAt: new Date(),
        },
      ],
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
    redisStore.clear();
    vi.clearAllMocks();

    process.env = { ...originalEnv };
    process.env.APP_ENV = "local";
    process.env.NODE_ENV = "test";
    process.env.ALLOW_REAL_EXTERNAL_APIS = "false";

    // Simular SET key val EX ttl NX real en memoria
    vi.mocked(redis.set).mockImplementation(
      (async (...args: unknown[]) => {
        const key = String(args[0]);
        const value = String(args[1]);
        const hasNx = args.some(
          (arg) => typeof arg === "string" && arg.toUpperCase() === "NX",
        );
        if (hasNx && redisStore.has(key)) {
          return null;
        }
        redisStore.set(key, value);
        return "OK";
      }) as unknown as typeof redis.set,
    );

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
    const service = await Service.create({
      nombre: "Urgencia Adulto",
      codigo: "URG",
      activo: true,
    });

    roleId = role._id as mongoose.Types.ObjectId;
    positionId = position._id as mongoose.Types.ObjectId;
    serviceId = service._id as mongoose.Types.ObjectId;

    const creator = await createStaff({
      rut: "11.111.111-1",
      firstName: "Admin",
      lastName: "Jefe",
      isActive: false,
    });
    creatorId = creator._id as mongoose.Types.ObjectId;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("envía shift_reminder solo al HONORARIO con reemplazo mañana, excluye PLANTA con es_libre: true y no consulta TurnAssignment para HONORARIO", async () => {
    // Referencia: 2026-06-10 18:00 Chile -> mañana es 2026-06-11
    const referenceDate = "2026-06-10T22:00:00.000Z"; // 18:00 CLT (UTC-4)
    const startDate = new Date("2026-06-10T00:00:00.000Z");
    const endDate = new Date("2026-06-15T23:59:59.999Z");

    const turnTypeLibre = await TurnType.create({
      nombre: "Cuarto Turno",
      codigo: "4T",
      cantidad_dias: 2,
      secuencia: [
        { dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" },
        { dia: 2, turno_entrada: null, turno_salida: null, es_libre: true, sigla: "X" },
      ],
    });

    const honorario = await createStaff({
      contractType: "HONORARIO",
      firstName: "Camila",
      lastName: "Rojas",
    });

    const plantaLibre = await createStaff({
      contractType: "PLANTA",
      firstName: "Diego",
      lastName: "Paredes",
    });

    const saliente = await createStaff({
      contractType: "CONTRATA",
      firstName: "TitularSecreto",
      lastName: "ApellidoSecreto",
      rut: "19.999.888-7",
      isActive: false,
    });

    // PLANTA tiene TurnAssignment donde día 1 (10 junio) trabaja y día 2 (11 junio = mañana) es_libre: true
    await TurnAssignment.create({
      staffId: plantaLibre._id,
      service: serviceId,
      turn_type: turnTypeLibre._id,
      start_date: startDate,
      end_date: endDate,
      snapshot_secuencia: [
        { dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" },
        { dia: 2, turno_entrada: undefined, turno_salida: undefined, es_libre: true, sigla: "X" },
      ],
    });

    // Incluso si existiera un TurnAssignment espurio para HONORARIO, jamás debe consultarse para él
    await TurnAssignment.create({
      staffId: honorario._id,
      service: serviceId,
      turn_type: turnTypeLibre._id,
      start_date: new Date("2026-06-11T00:00:00.000Z"),
      end_date: endDate,
      snapshot_secuencia: [
        { dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" },
      ],
    });

    // HONORARIO tiene reemplazo activo mañana (día 1 = 2026-06-11, trabaja)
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
      tipo_turno: "LARGO",
      fecha_inicio: new Date("2026-06-11T00:00:00.000Z"),
      fecha_termino: new Date("2026-06-12T23:59:59.999Z"),
      servicio: serviceId,
      snapshot_secuencia: [
        { dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" },
      ],
      status: "PENDIENTE",
      creado_por: creatorId,
    });

    const turnFindSpy = vi.spyOn(TurnAssignment, "find");
    const notifySpy = vi.spyOn(notificationService, "notifyUpcomingShift");
    const webPushSpy = vi.spyOn(notificationService, "sendWebPush");

    const result = await runDailyShiftReminders(referenceDate);

    expect(result.skipped).toBe(false);
    expect(result.date).toBe("2026-06-11");
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(notifySpy).toHaveBeenCalledWith(
      honorario._id.toString(),
      expect.objectContaining({
        date: "2026-06-11",
        serviceName: "Urgencia Adulto",
      }),
    );

    // Verificar que TurnAssignment.find nunca recibió el ID del HONORARIO
    for (const call of turnFindSpy.mock.calls) {
      const rawArgs = call as unknown[];
      const filter = rawArgs[0] as { staffId?: { $in?: unknown[] } } | undefined;
      const queriedIds = (filter?.staffId?.$in ?? []).map((id) => String(id));
      expect(queriedIds).not.toContain(honorario._id.toString());
    }

    // Privacidad PWA: sin PII del saliente ni motivo en payload Web Push
    expect(webPushSpy).toHaveBeenCalledTimes(1);
    const sentPayload = JSON.stringify(webPushSpy.mock.calls[0][1]);
    expect(sentPayload).not.toContain(saliente._id.toString());
    expect(sentPayload).not.toContain("19.999.888-7");
    expect(sentPayload).not.toContain("TitularSecreto");
    expect(sentPayload).not.toContain("ApellidoSecreto");
    expect(sentPayload).not.toContain("LICENCIA_MEDICA");
  });

  it("no ejecuta consulta alguna a TurnAssignment cuando solo existen funcionarios HONORARIO activos", async () => {
    const referenceDate = "2026-06-10T22:00:00.000Z";
    const honorario = await createStaff({ contractType: "HONORARIO" });
    const saliente = await createStaff({
      contractType: "PLANTA",
      isActive: false,
    });

    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "FERIADO_LEGAL",
      id_entrante: honorario._id,
      rut_entrante: honorario.rut,
      nombre_entrante: honorario.firstName,
      apellido_entrante: honorario.lastName,
      tipo_turno: "NOCHE",
      fecha_inicio: new Date("2026-06-11T00:00:00.000Z"),
      fecha_termino: new Date("2026-06-11T23:59:59.999Z"),
      servicio: serviceId,
      status: "CONFIRMADO",
      creado_por: creatorId,
    });

    const turnFindSpy = vi.spyOn(TurnAssignment, "find");
    const notifySpy = vi.spyOn(notificationService, "notifyUpcomingShift");

    await runDailyShiftReminders(referenceDate);

    expect(turnFindSpy).not.toHaveBeenCalled();
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(notifySpy).toHaveBeenCalledWith(
      honorario._id.toString(),
      expect.objectContaining({ date: "2026-06-11" }),
    );
  });

  it("excluye reemplazos ANULADO, staff isDeleted: true y staff isActive: false", async () => {
    const referenceDate = "2026-06-10T22:00:00.000Z";

    const activeHonorario = await createStaff({ contractType: "HONORARIO" });
    const deletedStaff = await createStaff({
      contractType: "HONORARIO",
      isDeleted: true,
    });
    const inactiveStaff = await createStaff({
      contractType: "HONORARIO",
      isActive: false,
    });
    const saliente = await createStaff({
      contractType: "PLANTA",
      isActive: false,
    });

    // Reemplazo ANULADO para staff activo
    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "OTRO",
      id_entrante: activeHonorario._id,
      rut_entrante: activeHonorario.rut,
      nombre_entrante: activeHonorario.firstName,
      apellido_entrante: activeHonorario.lastName,
      tipo_turno: "LARGO",
      fecha_inicio: new Date("2026-06-11T00:00:00.000Z"),
      fecha_termino: new Date("2026-06-11T23:59:59.999Z"),
      servicio: serviceId,
      status: "ANULADO",
      creado_por: creatorId,
    });

    // Reemplazo vigente pero para staff eliminado
    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "OTRO",
      id_entrante: deletedStaff._id,
      rut_entrante: deletedStaff.rut,
      nombre_entrante: deletedStaff.firstName,
      apellido_entrante: deletedStaff.lastName,
      tipo_turno: "LARGO",
      fecha_inicio: new Date("2026-06-11T00:00:00.000Z"),
      fecha_termino: new Date("2026-06-11T23:59:59.999Z"),
      servicio: serviceId,
      status: "PENDIENTE",
      creado_por: creatorId,
    });

    // Reemplazo vigente pero para staff inactivo
    await Replacement.create({
      id_saliente: saliente._id,
      rut_saliente: saliente.rut,
      nombre_saliente: saliente.firstName,
      apellido_saliente: saliente.lastName,
      motivo: "OTRO",
      id_entrante: inactiveStaff._id,
      rut_entrante: inactiveStaff.rut,
      nombre_entrante: inactiveStaff.firstName,
      apellido_entrante: inactiveStaff.lastName,
      tipo_turno: "LARGO",
      fecha_inicio: new Date("2026-06-11T00:00:00.000Z"),
      fecha_termino: new Date("2026-06-11T23:59:59.999Z"),
      servicio: serviceId,
      status: "PENDIENTE",
      creado_por: creatorId,
    });

    const notifySpy = vi.spyOn(notificationService, "notifyUpcomingShift");
    const result = await runDailyShiftReminders(referenceDate);

    expect(result.skipped).toBe(false);
    expect(notifySpy).not.toHaveBeenCalled();
  });

  it("respeta lock idempotente Redis SET NX EX: segunda ejecución misma fecha no reenvía", async () => {
    const referenceDate = "2026-06-10T22:00:00.000Z";
    const honorario = await createStaff({ contractType: "HONORARIO" });
    const saliente = await createStaff({
      contractType: "PLANTA",
      isActive: false,
    });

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
      tipo_turno: "LARGO",
      fecha_inicio: new Date("2026-06-11T00:00:00.000Z"),
      fecha_termino: new Date("2026-06-11T23:59:59.999Z"),
      servicio: serviceId,
      status: "PENDIENTE",
      creado_por: creatorId,
    });

    const notifySpy = vi.spyOn(notificationService, "notifyUpcomingShift");

    const first = await runDailyShiftReminders(referenceDate);
    const second = await runDailyShiftReminders(referenceDate);

    expect(first.skipped).toBe(false);
    expect(second.skipped).toBe(true);
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringContaining("2026-06-11"),
      expect.any(String),
      "EX",
      expect.any(Number),
      "NX",
    );
  });
});
