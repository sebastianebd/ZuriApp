import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import mongoose from "mongoose";
import { connect, closeDatabase, clearDatabase } from "../db-helper";
import shiftExceptionService from "../../services/shift-exception.service";
import Staff from "../../models/staff.model";
import Position from "../../models/position.model";
import Service from "../../models/service.model";
import Role from "../../models/role.model";
import TurnType from "../../models/turn-type.model";
import ReplacementModel from "../../models/replacement.model";
import { TurnAssignmentModel } from "../../models/turn-assignment.model";
import alertService from "../../services/alert.service";
import dashboardService from "../../services/dashboard.service";
import auditService from "../../services/audit.service";
import socketService from "../../services/socket.service";
import logger from "../../config/logger.config";

describe("ShiftExceptionService - createException populated fields (TDD RED)", () => {
  beforeAll(async () => {
    await connect();
  }, 60000);

  afterAll(async () => {
    await closeDatabase();
  }, 30000);

  afterEach(async () => {
    await clearDatabase();
  });

  it("debe retornar la excepción creada con created_by poblado (firstName, lastName) y staffId con positionId", async () => {
    // 1. Crear Role
    const role = await Role.create({
      name: "Técnico",
      code: "TEC",
      hasSystemAccess: true,
      permissions: ["*"],
    });

    // 2. Crear Position
    const position = await Position.create({
      name: "Técnico en Enfermería",
      position_code: "TENS-01",
      estamento: "TECNICO",
    });

    // 3. Crear Servicio
    const service = await Service.create({
      nombre: "Farmacia",
      sigla: "FARM",
      codigo: "FARM-01",
    });

    // 4. Crear TurnType
    const turnType = await TurnType.create({
      nombre: "Cuarto Turno",
      secuencia: [
        { dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" },
        { dia: 2, turno_entrada: "20:00", turno_salida: "08:00", es_libre: false, sigla: "N" },
        { dia: 3, turno_entrada: "08:00", turno_salida: "20:00", es_libre: true, sigla: "X" },
        { dia: 4, turno_entrada: "08:00", turno_salida: "20:00", es_libre: true, sigla: "X" },
      ],
    });

    // 5. Crear Staff (Funcionario asignado)
    const staff = await Staff.create({
      firstName: "Omar",
      lastName: "Barria",
      rut: "12.345.678-9",
      email: "omar.barria@hospital.cl",
      roleId: role._id,
      positionId: position._id,
      contractType: "CONTRATA",
      birthDate: new Date("1990-01-01"),
      address: "Calle 123",
      phone: "+56911112222",
      city: "Punta Arenas",
      department: "Farmacia",
      service: service._id,
      hireDate: new Date("2020-01-01"),
    });

    // 6. Crear Usuario creador (Enrique Admin)
    const creatorUser = await Staff.create({
      firstName: "Enrique",
      lastName: "Admin",
      rut: "11.222.333-4",
      email: "enrique.admin@hospital.cl",
      roleId: role._id,
      positionId: position._id,
      contractType: "PLANTA",
      birthDate: new Date("1985-05-15"),
      address: "Avenida Central 456",
      phone: "+56933334444",
      city: "Punta Arenas",
      department: "Administración",
      service: service._id,
      hireDate: new Date("2019-01-01"),
    });

    // 7. Crear TurnAssignment
    const assignment = await TurnAssignmentModel.create({
      staffId: staff._id,
      service: service._id,
      turn_type: turnType._id,
      start_date: new Date(2026, 8, 1),
      end_date: new Date(2026, 8, 30),
      snapshot_secuencia: turnType.secuencia,
    });

    // 8. Ejecutar createException
    const payload = {
      assignment_id: assignment._id.toString(),
      date: "2026-09-10T00:00:00.000Z",
      original_type: "Libre",
      override_type: "N",
      reason: "Cobertura de turno nocturno",
      created_by: creatorUser._id.toString(),
    };

    const createdException = await shiftExceptionService.createException(payload, {
      _id: creatorUser._id,
      firstName: "Enrique",
      lastName: "Admin",
    });

    // Validar que created_by esté poblado como objeto y contenga firstName y lastName
    expect(createdException.created_by).toBeDefined();
    expect(typeof createdException.created_by).toBe("object");
    expect((createdException.created_by as any).firstName).toBe("Enrique");
    expect((createdException.created_by as any).lastName).toBe("Admin");

    // Validar que assignment_id.staffId tenga positionId disponible
    const populatedAssignment = createdException.assignment_id as any;
    expect(populatedAssignment).toBeDefined();
    expect(populatedAssignment.staffId).toBeDefined();
    expect(populatedAssignment.staffId.positionId).toBeDefined();
  });

  it("deleteException debe poblar assignment_id.staffId y auditar el nombre del funcionario (no Desconocido)", async () => {
    const { vi } = await import("vitest");
    const auditService = (await import("../../services/audit.service")).default;
    const logSpy = vi.spyOn(auditService, "logAction").mockResolvedValue(undefined as any);

    const role = await Role.create({
      name: "Técnico",
      code: "TEC",
      hasSystemAccess: true,
      permissions: ["*"],
    });
    const position = await Position.create({
      name: "Técnico en Enfermería",
      position_code: "TENS-01",
      estamento: "TECNICO",
    });
    const service = await Service.create({
      nombre: "Farmacia",
      sigla: "FARM",
      codigo: "FARM-01",
    });
    const turnType = await TurnType.create({
      nombre: "Cuarto Turno",
      secuencia: [{ dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" }],
    });
    const staff = await Staff.create({
      firstName: "Omar",
      lastName: "Barria",
      rut: "12.345.678-9",
      email: "omar.barria@hospital.cl",
      roleId: role._id,
      positionId: position._id,
      contractType: "CONTRATA",
      birthDate: new Date("1990-01-01"),
      address: "Calle 123",
      phone: "+56911112222",
      city: "Punta Arenas",
      department: "Farmacia",
      service: service._id,
      hireDate: new Date("2020-01-01"),
    });
    const assignment = await TurnAssignmentModel.create({
      staffId: staff._id,
      service: service._id,
      turn_type: turnType._id,
      start_date: new Date("2026-09-01T00:00:00.000Z"),
      end_date: new Date("2026-09-30T00:00:00.000Z"),
      snapshot_secuencia: turnType.secuencia,
    });

    const created = await shiftExceptionService.createException(
      {
        assignment_id: assignment._id.toString(),
        date: "2026-09-10T00:00:00.000Z",
        original_type: "L",
        override_type: "N",
        created_by: staff._id.toString(),
      },
      { id: staff._id.toString(), name: "Admin" },
    );

    logSpy.mockClear();

    await shiftExceptionService.deleteException(created._id.toString(), {
      id: staff._id.toString(),
      name: "Admin",
    });

    expect(logSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.anything(),
      expect.stringContaining("Omar Barria"),
      expect.anything(),
      expect.any(String),
    );

    logSpy.mockRestore();
  });

  async function seedBaseEntities() {
    const role = await Role.create({
      name: "Técnico",
      code: "TEC",
      hasSystemAccess: true,
      permissions: ["*"],
    });
    const position = await Position.create({
      name: "Técnico en Enfermería",
      position_code: "TENS-01",
      estamento: "TECNICO",
    });
    const service = await Service.create({
      nombre: "Farmacia",
      sigla: "FARM",
      codigo: "FARM-01",
    });
    const turnType = await TurnType.create({
      nombre: "Cuarto Turno",
      secuencia: [
        { dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" },
      ],
    });
    const staff = await Staff.create({
      firstName: "Omar",
      lastName: "Barria",
      rut: "12.345.678-9",
      email: "omar.barria@hospital.cl",
      roleId: role._id,
      positionId: position._id,
      contractType: "CONTRATA",
      birthDate: new Date("1990-01-01"),
      address: "Calle 123",
      phone: "+56911112222",
      city: "Punta Arenas",
      department: "Farmacia",
      service: service._id,
      hireDate: new Date("2020-01-01"),
    });
    const incomingStaff = await Staff.create({
      firstName: "Lucia",
      lastName: "Soto",
      rut: "15.555.666-7",
      email: "lucia.soto@hospital.cl",
      roleId: role._id,
      positionId: position._id,
      contractType: "HONORARIO",
      birthDate: new Date("1992-03-10"),
      address: "Av. Sur 789",
      phone: "+56955556666",
      city: "Punta Arenas",
      department: "Farmacia",
      service: service._id,
      hireDate: new Date("2022-01-01"),
    });
    const assignment = await TurnAssignmentModel.create({
      staffId: staff._id,
      service: service._id,
      turn_type: turnType._id,
      start_date: new Date("2026-09-01T00:00:00.000Z"),
      end_date: new Date("2026-09-30T00:00:00.000Z"),
      snapshot_secuencia: turnType.secuencia,
    });
    const replacement = await ReplacementModel.create({
      id_negocio: `REP-${Date.now()}`,
      id_saliente: staff._id,
      rut_saliente: "12.345.678-9",
      nombre_saliente: "Omar",
      apellido_saliente: "Barria",
      id_entrante: incomingStaff._id,
      rut_entrante: "15.555.666-7",
      nombre_entrante: "Lucia",
      apellido_entrante: "Soto",
      fecha_inicio: new Date("2026-09-01T00:00:00.000Z"),
      fecha_termino: new Date("2026-09-30T00:00:00.000Z"),
      tipo_turno: "Cuarto Turno",
      tipo_cargo: "TENS",
      servicio: service._id.toString(),
      motivo: "LICENCIA_MEDICA",
      status: "EN CURSO",
      creado_por: staff._id,
    });

    return { role, position, service, turnType, staff, incomingStaff, assignment, replacement };
  }

  it("createException lanza AppError 400 cuando original_type y override_type son iguales", async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();
    await expect(
      shiftExceptionService.createException(
        {
          assignment_id: fakeId,
          date: "2026-09-10T00:00:00.000Z",
          original_type: "L",
          override_type: "L",
        },
        null,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("createException lanza AppError 404 si el assignment_id no existe en TurnAssignment ni Replacement", async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();
    await expect(
      shiftExceptionService.createException(
        {
          assignment_id: fakeId,
          date: "2026-09-10T00:00:00.000Z",
          original_type: "L",
          override_type: "N",
        },
        null,
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("createException sobre Replacement audita entrante, invalida caché y no revierte si falla evaluación de alertas", async () => {
    const { staff, incomingStaff, replacement, service } = await seedBaseEntities();
    const auditSpy = vi.spyOn(auditService, "logAction").mockResolvedValue(undefined as never);
    const cacheSpy = vi.spyOn(dashboardService, "invalidateDashboardCache").mockResolvedValue(undefined);
    const alertSpy = vi
      .spyOn(alertService, "evaluateForStaff")
      .mockRejectedValue(new Error("Alert engine down"));
    const loggerErrSpy = vi.spyOn(logger, "error").mockImplementation(() => logger);

    const created = await shiftExceptionService.createException(
      {
        assignment_id: replacement._id.toString(),
        date: "2026-09-12T00:00:00.000Z",
        original_type: "L",
        override_type: "N",
        reason: "Cobertura",
      },
      { _id: staff._id, firstName: "Omar", lastName: "Barria" },
    );

    expect(created.assignment_model).toBe("Replacement");
    expect(auditSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.anything(),
      expect.stringContaining("LUCIA SOTO"),
      expect.anything(),
      created._id.toString(),
    );
    expect(cacheSpy).toHaveBeenCalledWith(service._id.toString());
    expect(alertSpy).toHaveBeenCalledWith(
      expect.stringContaining(incomingStaff._id.toString()),
      service._id.toString(),
      expect.any(Date),
    );

    // Esperar microtask del .catch en evaluateForStaff
    await new Promise((r) => setTimeout(r, 20));
    expect(loggerErrSpy).toHaveBeenCalledWith(
      "Error evaluating alerts:",
      expect.any(Error),
    );

    auditSpy.mockRestore();
    cacheSpy.mockRestore();
    alertSpy.mockRestore();
    loggerErrSpy.mockRestore();
  });

  it("getExceptions filtra por rango de fechas (con T y sin T) y puebla TurnAssignment y Replacement", async () => {
    const { staff, assignment, replacement } = await seedBaseEntities();

    await shiftExceptionService.createException(
      {
        assignment_id: assignment._id.toString(),
        date: "2026-09-10T00:00:00.000Z",
        original_type: "L",
        override_type: "N",
        created_by: staff._id.toString(),
      },
      null,
    );
    await shiftExceptionService.createException(
      {
        assignment_id: replacement._id.toString(),
        date: "2026-09-15T00:00:00.000Z",
        original_type: "N",
        override_type: "L",
        created_by: staff._id.toString(),
      },
      null,
    );

    const all = await shiftExceptionService.getExceptions({
      start_date: "2026-09-01",
      end_date: "2026-09-30T23:59:59.999Z",
    });
    expect(all).toHaveLength(2);

    const onlyAssignment = await shiftExceptionService.getExceptions({
      assignment_id: assignment._id.toString(),
    });
    expect(onlyAssignment).toHaveLength(1);
    expect(onlyAssignment[0].assignment_model).toBe("TurnAssignment");

    const onlyReplacement = await shiftExceptionService.getExceptions({
      assignment_id: replacement._id.toString(),
      start_date: "2026-09-14T00:00:00.000Z",
      end_date: "2026-09-20",
    });
    expect(onlyReplacement).toHaveLength(1);
    expect(onlyReplacement[0].assignment_model).toBe("Replacement");
  });

  it("getExceptionById retorna la excepción y lanza 404 cuando no existe", async () => {
    const { staff, assignment } = await seedBaseEntities();
    const created = await shiftExceptionService.createException(
      {
        assignment_id: assignment._id.toString(),
        date: "2026-09-10T00:00:00.000Z",
        original_type: "L",
        override_type: "N",
        created_by: staff._id.toString(),
      },
      null,
    );

    const found = await shiftExceptionService.getExceptionById(created._id.toString());
    expect(found._id.toString()).toBe(created._id.toString());

    const fakeId = new mongoose.Types.ObjectId().toString();
    await expect(shiftExceptionService.getExceptionById(fakeId)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("deleteException lanza 404 cuando no existe", async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();
    await expect(shiftExceptionService.deleteException(fakeId, null)).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("deleteException sobre Replacement audita entrante, invalida caché y captura error de alertas", async () => {
    const { staff, incomingStaff, replacement, service } = await seedBaseEntities();
    const created = await shiftExceptionService.createException(
      {
        assignment_id: replacement._id.toString(),
        date: "2026-09-18T00:00:00.000Z",
        original_type: "L",
        override_type: "N",
        created_by: staff._id.toString(),
      },
      null,
    );

    const auditSpy = vi.spyOn(auditService, "logAction").mockResolvedValue(undefined as never);
    const cacheSpy = vi.spyOn(dashboardService, "invalidateDashboardCache").mockResolvedValue(undefined);
    const alertSpy = vi
      .spyOn(alertService, "evaluateForStaff")
      .mockRejectedValue(new Error("Alert error on delete"));
    const loggerErrSpy = vi.spyOn(logger, "error").mockImplementation(() => logger);

    await shiftExceptionService.deleteException(created._id.toString(), {
      _id: staff._id,
      firstName: "Omar",
      lastName: "Barria",
    });

    expect(auditSpy).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.anything(),
      expect.stringContaining("LUCIA SOTO"),
      expect.anything(),
      created._id.toString(),
    );
    expect(cacheSpy).toHaveBeenCalledWith(service._id.toString());
    expect(alertSpy).toHaveBeenCalledWith(
      expect.stringContaining(incomingStaff._id.toString()),
      service._id.toString(),
      expect.any(Date),
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(loggerErrSpy).toHaveBeenCalledWith(
      "Error evaluating alerts on deleteException:",
      expect.any(Error),
    );

    auditSpy.mockRestore();
    cacheSpy.mockRestore();
    alertSpy.mockRestore();
    loggerErrSpy.mockRestore();
  });

  it("createException sobre Replacement con id_entrante poblado envía solo el _id string a socketService y alertService", async () => {
    const { staff, incomingStaff, replacement, service } = await seedBaseEntities();
    const auditSpy = vi.spyOn(auditService, "logAction").mockResolvedValue(undefined as never);
    const cacheSpy = vi.spyOn(dashboardService, "invalidateDashboardCache").mockResolvedValue(undefined);
    const socketSpy = vi.spyOn(socketService, "emitTurnUpdate").mockImplementation(() => {});
    const alertSpy = vi.spyOn(alertService, "evaluateForStaff").mockResolvedValue(undefined as never);

    try {
      const created = await shiftExceptionService.createException(
        {
          assignment_id: replacement._id.toString(),
          date: "2026-09-12T00:00:00.000Z",
          original_type: "L",
          override_type: "N",
          reason: "Cobertura",
        },
        { _id: staff._id, firstName: "Omar", lastName: "Barria" },
      );

      expect(created.assignment_model).toBe("Replacement");
      expect(socketSpy).toHaveBeenCalledWith(incomingStaff._id.toString());
      expect(alertSpy).toHaveBeenCalledWith(
        incomingStaff._id.toString(),
        service._id.toString(),
        expect.any(Date),
      );
    } finally {
      auditSpy.mockRestore();
      cacheSpy.mockRestore();
      socketSpy.mockRestore();
      alertSpy.mockRestore();
    }
  });
});
