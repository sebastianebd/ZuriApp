import { describe, it, expect, vi, beforeEach } from "vitest";
import replacementService, { getCleanBodyForDiff } from "../../services/replacement.service";
import Reemplazo from "../../models/replacement.model";
import mongoose from "mongoose";
import * as redisConfig from "../../config/redis.config";
import socketService from "../../services/socket.service";
import notificationService from "../../services/notification.service";
import dashboardService from "../../services/dashboard.service";
import alertService from "../../services/alert.service";
import logger from "../../config/logger.config";

const mockSentryCapture = vi.hoisted(() => vi.fn());
vi.mock("@sentry/node", () => ({
  captureException: mockSentryCapture,
}));

// Mock de Dependencias:
// Mockeamos totalmente el modelo Mongoose 'Reemplazo' y 'TurnType' para que las pruebas unitarias
// no dependan de una conexión a base de datos.
vi.mock("../../models/replacement.model", async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    default: Object.assign(
      vi.fn(), // Constructor
      {
        find: vi.fn(),
        findById: vi.fn(),
        findByIdAndUpdate: vi.fn(),
        countDocuments: vi.fn(),
      },
    ),
    REPLACEMENT_AUDIT_FIELDS: [],
  };
});
vi.mock("../../models/turn-type.model", () => ({
  default: {
    findOne: vi.fn(),
  },
  TURN_TYPE_AUDIT_FIELDS: [],
}));

describe("Replacement Service - Unit Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("registrar()", () => {
    it("debería crear un reemplazo con estado PENDIENTE para una fecha futura", async () => {
      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + 10);

      const mockData: any = {
        fecha_inicio: futureDate.toISOString(),
        fecha_termino: new Date(
          futureDate.getTime() + 86400000 * 30,
        ).toISOString(),
        tipo_turno: "DIURNO",
        servicio: "UCI",
      };

      const mockTurnType = {
        _id: "turntype123",
        nombre: "DIURNO",
        toObject: () => ({
          secuencia: [{ dia: 1, turno: "D", color: "#fff" }],
        }),
      };

      const mockSavedReplacement = {
        id_entrante: new mongoose.Types.ObjectId("507f1f77bcf86cd799439011"),
        status: "PENDIENTE",
        _id: "replacement123",
      };

      // Import dinámico necesario dentro del mock de vitest si se usa fuera del factory inicial
      const TurnTypeModel = await import("../../models/turn-type.model");
      (TurnTypeModel.default.findOne as any).mockResolvedValue(mockTurnType);
      (Reemplazo as any).mockImplementation(function (this: any, data: any) {
        Object.assign(this, data);
        this.save = vi.fn().mockResolvedValue(mockSavedReplacement);
      });

      const result = await replacementService.registrar(mockData);

      // Regla de Negocio:
      // Si el reemplazo inicia en el futuro, no debe estar activo inmediatamente.
      expect(result.status).toBe("PENDIENTE");
    });

    it("debería crear un reemplazo con estado EN CURSO para fechas actuales o pasadas", async () => {
      const pastDate = new Date();
      pastDate.setDate(pastDate.getDate() - 5);

      const mockData: any = {
        fecha_inicio: pastDate.toISOString(),
        fecha_termino: new Date().toISOString(),
        tipo_turno: "NOCTURNO",
      };

      const mockTurnType = {
        _id: "turntype456",
        toObject: () => ({ secuencia: [] }),
      };

      const mockSavedReplacement = {
        ...mockData,
        status: "EN CURSO",
      };

      const TurnTypeModel = await import("../../models/turn-type.model");
      (TurnTypeModel.default.findOne as any).mockResolvedValue(mockTurnType);
      (Reemplazo as any).mockImplementation(function (this: any, data: any) {
        Object.assign(this, data);
        this.save = vi.fn().mockResolvedValue(mockSavedReplacement);
      });

      const result = await replacementService.registrar(mockData);

      // Regla de Negocio:
      // Si la fecha de inicio ya pasó o es hoy, el reemplazo entra en vigor inmediatamente.
      expect(result.status).toBe("EN CURSO");
    });

    it("debería manejar gracefully si TurnType no existe (aunque idealmente debería validarse antes)", async () => {
      const mockData: any = {
        fecha_inicio: new Date("2024-05-01"),
        fecha_termino: new Date("2024-05-10"),
        tipo_turno: "N",
      };

      const TurnTypeModel = await import("../../models/turn-type.model");
      (TurnTypeModel.default.findOne as any).mockResolvedValue(null);
      (Reemplazo as any).mockImplementation(function (this: any, data: any) {
        Object.assign(this, data);
        this.save = vi.fn().mockResolvedValue({ ...data, _id: "test" });
      });

      const result = await replacementService.registrar(mockData);

      expect(result).toBeDefined();
    });
  });

  describe("obtenerActivosPaginado()", () => {
    it("debería retornar reemplazos activos paginados", async () => {
      const mockReplacements = [
        { _id: "1", status: "EN CURSO" },
        { _id: "2", status: "PENDIENTE" },
      ];

      (Reemplazo.find as any).mockReturnValue({
        populate: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue(mockReplacements),
      });
      (Reemplazo.countDocuments as any).mockResolvedValue(2);

      const result = await replacementService.obtenerActivosPaginado({
        page: 1,
        limit: 10,
      });

      expect(result.reemplazos).toEqual(mockReplacements);
      expect(result.pagination.totalItems).toBe(2);
      expect(result.pagination.currentPage).toBe(1);
    });

    it("debería filtrar por término de búsqueda (nombre/apellido)", async () => {
      (Reemplazo.find as any).mockReturnValue({
        populate: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([]),
      });
      (Reemplazo.countDocuments as any).mockResolvedValue(0);

      await replacementService.obtenerActivosPaginado({
        search: "Juan",
        page: 1,
        limit: 10,
      });

      expect(Reemplazo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          $or: expect.any(Array),
        }),
      );
    });

    it("debería filtrar por servicio", async () => {
      (Reemplazo.find as any).mockReturnValue({
        populate: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([]),
      });
      (Reemplazo.countDocuments as any).mockResolvedValue(0);

      await replacementService.obtenerActivosPaginado({
        servicio: "UCI",
        page: 1,
        limit: 10,
      });

      expect(Reemplazo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          servicio: "UCI",
        }),
      );
    });
  });

  describe("actualizar()", () => {
    it("debería actualizar campos de un reemplazo", async () => {
      const mockUpdated = {
        _id: new mongoose.Types.ObjectId("507f1f77bcf86cd799439011"),
        status: "EN CURSO",
        servicio: "Urgencias",
      };

      (Reemplazo.findByIdAndUpdate as any).mockResolvedValue(mockUpdated);
      (Reemplazo.findById as any).mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue(mockUpdated),
        }),
      });

      const result = await replacementService.actualizar("replacement123", {
        servicio: new mongoose.Types.ObjectId("507f1f77bcf86cd799439011") as any,
      });

      expect(result).toEqual(mockUpdated);
      expect(Reemplazo.findByIdAndUpdate).toHaveBeenCalledWith(
        "replacement123",
        { servicio: new mongoose.Types.ObjectId("507f1f77bcf86cd799439011") },
        { new: true },
      );
    });
  });

  describe("finalizarReemplazo()", () => {
    it("debería establecer el estado a FINALIZADO", async () => {
      const mockFinalized = {
        _id: "replacement123",
        status: "FINALIZADO",
      };

      (Reemplazo.findByIdAndUpdate as any).mockResolvedValue(mockFinalized);
      (Reemplazo.findById as any).mockResolvedValue(mockFinalized);

      const result =
        await replacementService.finalizarReemplazo("replacement123");

      expect(result).toBeDefined();
      expect(result?.status).toBe("FINALIZADO");
      expect(Reemplazo.findByIdAndUpdate).toHaveBeenCalledWith(
        "replacement123",
        expect.objectContaining({ status: "FINALIZADO" }),
        { new: true },
      );
    });
  });

  describe("anularReemplazo()", () => {
    it("debería establecer el estado a ANULADO", async () => {
      const mockAnulled = {
        _id: "replacement123",
        status: "ANULADO",
      };

      (Reemplazo.findByIdAndUpdate as any).mockResolvedValue(mockAnulled);
      (Reemplazo.findById as any).mockResolvedValue(mockAnulled);

      const result = await replacementService.anularReemplazo("replacement123");

      expect(result).toBeDefined();
      expect(result?.status).toBe("ANULADO");
    });
  });

  describe("sustituir()", () => {
    it("debería finalizar (corte anticipado) el reemplazo antiguo y crear uno nuevo", async () => {
      // Caso Complejo: Sustitución de reemplazo
      // Esto sucede cuando un reemplazante no puede continuar y otro toma su lugar a mitad del periodo.
      const mockPayload = {
        id_registro_a: "old123",
        fecha_corte_a: "2024-06-15",
        nuevo_entrante: {
          id_entrante: "user456",
          rut_entrante: "98765432-1",
          nombre_entrante: "Maria",
          apellido_entrante: "Lopez",
        },
        datos_base_evento: {
          id_evento_principal: "event123",
          id_saliente: "user789",
          rut_saliente: "11111111-1",
          nombre_saliente: "Pedro",
          apellido_saliente: "Gomez",
          tipo_cargo: "ENFERMERA",
          tipo_turno: "DIURNO",
          servicio: "UCI",
          fecha_termino_original: "2024-12-31",
        },
      };

      const mockOldReplacement = {
        _id: "old123",
        status: "INTERRUMPIDO",
        creado_por: "admin123",
        save: vi.fn().mockResolvedValue(true)
      };

      const mockNewReplacement = {
        _id: "new123",
        status: "EN CURSO",
        save: vi.fn().mockResolvedValue({ _id: "new123", status: "EN CURSO" }),
      };

      (Reemplazo.findByIdAndUpdate as any).mockResolvedValue(
        mockOldReplacement,
      );
      (Reemplazo as any).mockImplementation(function (this: any, data: any) {
        Object.assign(this, data);
        this.save = vi
          .fn()
          .mockResolvedValue({ _id: "new123", status: "EN CURSO" });
      });

      const mongoose = require("mongoose");
      const sessionMock = { 
        startTransaction: vi.fn(), 
        commitTransaction: vi.fn(), 
        abortTransaction: vi.fn(), 
        endSession: vi.fn(),
        withTransaction: vi.fn().mockImplementation((cb) => cb())
      };
      mongoose.startSession = vi.fn().mockResolvedValue(sessionMock);
      
      (Reemplazo.findById as any) = vi.fn().mockReturnValue({ session: vi.fn().mockResolvedValue(mockOldReplacement) });

      const result = await replacementService.sustituir(mockPayload);

      expect(result).toHaveLength(2);
      expect(result![0]).toEqual(mockOldReplacement);
      // Validamos que se marque el corte anticipado en el registro original
      expect(Reemplazo.findByIdAndUpdate).toHaveBeenCalledWith(
        "old123",
        expect.objectContaining({
          corte_anticipado: true,
        }),
        { new: true, session: expect.any(Object) },
      );
    });

    it("debería lanzar error si el reemplazo antiguo no existe", async () => {
      const mockPayload = {
        id_registro_a: "invalid123",
        fecha_corte_a: "2024-06-15",
        nuevo_entrante: {
          id_entrante: "user456",
          rut_entrante: "98765432-1",
          nombre_entrante: "Maria",
          apellido_entrante: "Lopez",
        },
        datos_base_evento: {
          id_evento_principal: "event123",
          id_saliente: "user789",
          rut_saliente: "11111111-1",
          nombre_saliente: "Pedro",
          apellido_saliente: "Gomez",
          tipo_cargo: "ENFERMERA",
          tipo_turno: "DIURNO",
          servicio: "UCI",
          fecha_termino_original: "2024-12-31",
        },
      };

      const mongoose = require("mongoose");
      const sessionMock = { 
        startTransaction: vi.fn(), 
        commitTransaction: vi.fn(), 
        abortTransaction: vi.fn(), 
        endSession: vi.fn(),
        withTransaction: vi.fn().mockImplementation((cb) => cb())
      };
      mongoose.startSession = vi.fn().mockResolvedValue(sessionMock);
      
      (Reemplazo.findByIdAndUpdate as any).mockResolvedValue(null);

      await expect(replacementService.sustituir(mockPayload)).rejects.toThrow(
        "no encontrado",
      );
    });

    it("debería lanzar error si faltan datos esenciales", async () => {
      await expect(
        replacementService.sustituir({
          id_registro_a: "",
          fecha_corte_a: "",
          nuevo_entrante: null as any,
          datos_base_evento: null as any,
        }),
      ).rejects.toThrow("Faltan datos esenciales");
    });
  });

  describe("obtenerHistorialUsuario()", () => {
    it("debería retornar historial unificado (como entrante y como saliente)", async () => {
      // Vista 360 del usuario: Necesitamos ver todas las veces que ha reemplazado
      // Y todas las veces que ha sido reemplazado.
      const mockHistory = [
        { _id: "1", id_entrante: "user123" },
        { _id: "2", id_saliente: "user123" },
      ];

      (Reemplazo.find as any).mockReturnValue({
        lean: vi.fn().mockResolvedValue(mockHistory),
      });

      const result =
        await replacementService.obtenerHistorialStaff("user123");

      expect(result).toEqual(mockHistory);
      expect(Reemplazo.find).toHaveBeenCalledWith({
        $or: [{ id_entrante: "user123" }, { id_saliente: "user123" }],
      });
    });
  });

  describe("obtenerInactivosPaginados() - Cache Key por página", () => {
    it("debería usar claves de caché distintas para pagina=1 y pagina=2", async () => {
      const redisConfig = await import("../../config/redis.config");
      const getSpy = vi.spyOn(redisConfig, "get").mockResolvedValue(null);
      const setSpy = vi.spyOn(redisConfig, "set").mockResolvedValue(undefined as any);

      const mockChain = {
        populate: vi.fn().mockReturnThis(),
        sort: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([]),
        exec: vi.fn().mockResolvedValue([]),
      };
      (Reemplazo.find as any).mockReturnValue(mockChain);
      (Reemplazo.countDocuments as any).mockResolvedValue(0);

      await replacementService.obtenerInactivosPaginados({}, 1, 10);
      await replacementService.obtenerInactivosPaginados({}, 2, 10);

      const keys = getSpy.mock.calls.map((c) => c[0]);
      expect(keys[0]).toContain("p1");
      expect(keys[1]).toContain("p2");
      expect(keys[0]).not.toBe(keys[1]);

      getSpy.mockRestore();
      setSpy.mockRestore();
    });
  });

  describe("registrar() - caché, alertas y resiliencia", () => {
    it("invalida caché, emite turn:update y no revierte si falla evaluación de alertas", async () => {
      const delPatternSpy = vi.spyOn(redisConfig, "delPattern").mockResolvedValue(undefined as never);
      const cacheSpy = vi.spyOn(dashboardService, "invalidateDashboardCache").mockResolvedValue(undefined);
      const alertSpy = vi.spyOn(alertService, "evaluateForStaff").mockRejectedValue(new Error("Alert down"));
      const socketSpy = vi.spyOn(socketService, "emitTurnUpdate").mockImplementation(() => {});
      const loggerErrSpy = vi.spyOn(logger, "error").mockImplementation(() => logger);

      const TurnTypeModel = await import("../../models/turn-type.model");
      (TurnTypeModel.default.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      const serviceId = new mongoose.Types.ObjectId();
      const savedDoc = {
        _id: "rep-1",
        status: "EN CURSO",
        servicio: serviceId.toString(),
        id_entrante: "staff-1",
        fecha_inicio: new Date("2025-01-01"),
      };
      (Reemplazo as unknown as ReturnType<typeof vi.fn>).mockImplementation(function (this: Record<string, unknown>, data: Record<string, unknown>) {
        Object.assign(this, data);
        this.save = vi.fn().mockResolvedValue(savedDoc);
      });

      const result = await replacementService.registrar({
        fecha_inicio: new Date("2025-01-01"),
        fecha_termino: new Date("2025-01-10"),
        tipo_turno: "DIURNO",
        servicio: serviceId,
        id_entrante: new mongoose.Types.ObjectId("507f1f77bcf86cd799439011"),
      });

      expect(result).toEqual(savedDoc);
      expect(delPatternSpy).toHaveBeenCalledWith("replacements:*");
      expect(cacheSpy).toHaveBeenCalledWith(serviceId.toString());
      expect(alertSpy).toHaveBeenCalled();
      expect(socketSpy).toHaveBeenCalledWith("staff-1");

      await new Promise((r) => setTimeout(r, 20));
      expect(loggerErrSpy).toHaveBeenCalledWith("Error evaluating alerts:", expect.any(Error));

      delPatternSpy.mockRestore();
      cacheSpy.mockRestore();
      alertSpy.mockRestore();
      socketSpy.mockRestore();
      loggerErrSpy.mockRestore();
    });
  });

  describe("obtenerActivos() y obtenerPorId()", () => {
    it("obtenerActivos consulta EN CURSO y PENDIENTE", async () => {
      const mockChain = {
        populate: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([{ _id: "1" }]),
      };
      (Reemplazo.find as ReturnType<typeof vi.fn>).mockReturnValue(mockChain);

      const res = await replacementService.obtenerActivos();
      expect(res).toEqual([{ _id: "1" }]);
      expect(Reemplazo.find).toHaveBeenCalledWith({
        status: { $in: ["EN CURSO", "PENDIENTE"] },
      });
    });

    it("obtenerPorId delega en findById().lean()", async () => {
      (Reemplazo.findById as ReturnType<typeof vi.fn>).mockReturnValue({
        lean: vi.fn().mockResolvedValue({ _id: "abc" }),
      });

      const res = await replacementService.obtenerPorId("abc");
      expect(res).toEqual({ _id: "abc" });
    });
  });

  describe("obtenerActivosPaginado() - filtros, estados y caché", () => {
    it("retorna desde caché si existe", async () => {
      const cached = { reemplazos: [{ _id: "cached" }], pagination: { currentPage: 1 } };
      const getSpy = vi.spyOn(redisConfig, "get").mockResolvedValue(cached);

      const res = await replacementService.obtenerActivosPaginado({ page: 1, limit: 10 });
      expect(res).toEqual(cached);
      expect(Reemplazo.find).not.toHaveBeenCalled();

      getSpy.mockRestore();
    });

    it.each([
      ["active", { $in: ["EN CURSO", "PENDIENTE", "CONFIRMADO"] }],
      ["completed", { $in: ["FINALIZADO", "INTERRUMPIDO"] }],
      ["cancelled", { $in: ["CANCELADO", "ANULADO", "RECHAZADO"] }],
      ["pendiente", "PENDIENTE"],
    ])("aplica filtro de status=%s", async (status, expected) => {
      const getSpy = vi.spyOn(redisConfig, "get").mockResolvedValue(null);
      const setSpy = vi.spyOn(redisConfig, "set").mockResolvedValue(undefined as never);
      (Reemplazo.find as ReturnType<typeof vi.fn>).mockReturnValue({
        populate: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([]),
      });
      (Reemplazo.countDocuments as ReturnType<typeof vi.fn>).mockResolvedValue(0);

      await replacementService.obtenerActivosPaginado({
        status,
        fechaInicio: "2026-01-01",
        fechaFin: "2026-01-31",
        rutSaliente: "12.345.678-9",
        rutEntrante: "98.765.432-1",
        motivo: "Licencia Médica",
        page: 1,
        limit: 10,
      });

      expect(Reemplazo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          status: expected,
          motivo: "Licencia Médica",
          rut_saliente: expect.any(RegExp),
          rut_entrante: expect.any(RegExp),
          $and: [{ fecha_inicio: { $gte: "2026-01-01" } }, { fecha_termino: { $lte: "2026-01-31" } }],
        }),
      );

      getSpy.mockRestore();
      setSpy.mockRestore();
    });
  });

  describe("obtenerReemplazosGrilla()", () => {
    it("retorna caché si existe y sino consulta BD excluyendo estados anulados", async () => {
      const getSpy = vi.spyOn(redisConfig, "get").mockResolvedValueOnce([{ _id: "c1" }]).mockResolvedValueOnce(null);
      const setSpy = vi.spyOn(redisConfig, "set").mockResolvedValue(undefined as never);

      const cached = await replacementService.obtenerReemplazosGrilla({
        servicio: "UCI",
        fechaInicio: "2026-01-01",
        fechaFin: "2026-01-31",
      });
      expect(cached).toEqual([{ _id: "c1" }]);

      (Reemplazo.find as ReturnType<typeof vi.fn>).mockReturnValue({
        populate: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([{ _id: "db1" }]),
      });

      const fresh = await replacementService.obtenerReemplazosGrilla({
        servicio: "UCI",
        fechaInicio: "2026-01-01",
        fechaFin: "2026-01-31",
      });
      expect(fresh).toEqual([{ _id: "db1" }]);
      expect(setSpy).toHaveBeenCalled();

      getSpy.mockRestore();
      setSpy.mockRestore();
    });
  });

  describe("obtenerInactivosPaginados() - filtros y caché", () => {
    it("retorna caché si existe y aplica filtros de servicio/rut/fechas cuando no hay caché", async () => {
      const getSpy = vi
        .spyOn(redisConfig, "get")
        .mockResolvedValueOnce({ registros: [{ _id: "c" }] })
        .mockResolvedValueOnce(null);
      const setSpy = vi.spyOn(redisConfig, "set").mockResolvedValue(undefined as never);

      const cached = await replacementService.obtenerInactivosPaginados({}, 1, 10);
      expect(cached).toEqual({ registros: [{ _id: "c" }] });

      (Reemplazo.find as ReturnType<typeof vi.fn>).mockReturnValue({
        populate: vi.fn().mockReturnThis(),
        sort: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue([]),
      });
      (Reemplazo.countDocuments as ReturnType<typeof vi.fn>).mockResolvedValue(0);

      await replacementService.obtenerInactivosPaginados(
        {
          servicio: "UCI",
          rutSaliente: "12345678-9",
          rutEntrante: "98765432-1",
          fechaInicio: "2026-01-01",
          fechaFin: "2026-01-31",
        },
        1,
        10,
      );

      expect(Reemplazo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          servicio: "UCI",
          rut_saliente: expect.any(Object),
          rut_entrante: expect.any(Object),
          $and: [{ fecha_inicio: { $gte: "2026-01-01" } }, { fecha_termino: { $lte: "2026-01-31" } }],
        }),
      );

      getSpy.mockRestore();
      setSpy.mockRestore();
    });
  });

  describe("actualizar() - TurnType y resiliencia de notificaciones", () => {
    it("lanza error 400 si tipo_turno no existe o está inactivo", async () => {
      const TurnTypeModel = await import("../../models/turn-type.model");
      (TurnTypeModel.default.findOne as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      await expect(
        replacementService.actualizar("rep-1", { tipo_turno: "INEXISTENTE" }),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("actualiza tipo_turno válido, invalida ambos servicios si cambia, y no revierte si falla Web Push", async () => {
      const TurnTypeModel = await import("../../models/turn-type.model");
      (TurnTypeModel.default.findOne as ReturnType<typeof vi.fn>).mockResolvedValue({
        _id: "tt-1",
        toObject: () => ({ secuencia: [{ dia: 1, turno: "D", color: "#000" }] }),
      });

      const cacheSpy = vi.spyOn(dashboardService, "invalidateDashboardCache").mockResolvedValue(undefined);
      const delPatternSpy = vi.spyOn(redisConfig, "delPattern").mockResolvedValue(undefined as never);
      const pushSpy = vi.spyOn(notificationService, "sendWebPush").mockRejectedValue(new Error("Push failed"));
      mockSentryCapture.mockClear();
      const loggerErrSpy = vi.spyOn(logger, "error").mockImplementation(() => logger);
      const emitTurnSpy = vi.spyOn(socketService, "emitTurnUpdate").mockImplementation(() => {});
      const emitNotifSpy = vi.spyOn(socketService, "emitPortalNotification").mockImplementation(() => {});

      (Reemplazo.findById as ReturnType<typeof vi.fn>).mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue({ servicio: "SERV_A" }),
        }),
      });
      const servB = new mongoose.Types.ObjectId();
      const updatedDoc = {
        _id: "rep-1",
        servicio: servB.toString(),
        id_entrante: "staff-99",
        tipo_turno: "DIURNO",
        fecha_inicio: new Date("2026-09-01T00:00:00.000Z"),
        fecha_termino: new Date("2026-09-10T00:00:00.000Z"),
      };
      (Reemplazo.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(updatedDoc);

      const res = await replacementService.actualizar("rep-1", {
        tipo_turno: "DIURNO",
        servicio: servB,
      });

      expect(res).toEqual(updatedDoc);
      expect(cacheSpy).toHaveBeenCalledWith("SERV_A");
      expect(cacheSpy).toHaveBeenCalledWith(servB.toString());
      expect(emitTurnSpy).toHaveBeenCalledWith("staff-99");
      expect(emitNotifSpy).toHaveBeenCalledWith(
        "staff-99",
        expect.objectContaining({ type: "shift_cancelled", title: "Cambio en tu turno asignado" }),
      );

      await new Promise((r) => setTimeout(r, 20));
      expect(pushSpy).toHaveBeenCalled();
      expect(mockSentryCapture).toHaveBeenCalled();
      expect(loggerErrSpy).toHaveBeenCalled();

      cacheSpy.mockRestore();
      delPatternSpy.mockRestore();
      pushSpy.mockRestore();
      loggerErrSpy.mockRestore();
      emitTurnSpy.mockRestore();
      emitNotifSpy.mockRestore();
    });
  });

  describe("finalizarReemplazo() y anularReemplazo() - notificaciones y caché", () => {
    it("finalizarReemplazo acepta fechaTermino, invalida caché y notifica sin revertir ante fallo Push", async () => {
      const cacheSpy = vi.spyOn(dashboardService, "invalidateDashboardCache").mockResolvedValue(undefined);
      const delPatternSpy = vi.spyOn(redisConfig, "delPattern").mockResolvedValue(undefined as never);
      const pushSpy = vi.spyOn(notificationService, "sendWebPush").mockRejectedValue(new Error("Push down"));
      const emitNotifSpy = vi.spyOn(socketService, "emitPortalNotification").mockImplementation(() => {});
      const emitHistorySpy = vi.spyOn(socketService, "emitHistoryUpdate").mockImplementation(() => {});
      const loggerErrSpy = vi.spyOn(logger, "error").mockImplementation(() => logger);

      const finalizedDoc = {
        _id: "rep-fin",
        status: "FINALIZADO",
        servicio: "UCI",
        id_entrante: "staff-fin",
        tipo_turno: "NOCTURNO",
        fecha_inicio: "invalid-date",
        fecha_termino: undefined,
      };
      (Reemplazo.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(finalizedDoc);

      const res = await replacementService.finalizarReemplazo("rep-fin", "2026-09-20T00:00:00.000Z");
      expect(res).toEqual(finalizedDoc);
      expect(cacheSpy).toHaveBeenCalledWith("UCI");
      expect(emitHistorySpy).toHaveBeenCalledWith("finalize", "rep-fin");
      expect(emitNotifSpy).toHaveBeenCalledWith(
        "staff-fin",
        expect.objectContaining({ title: "Turno finalizado" }),
      );

      await new Promise((r) => setTimeout(r, 20));
      expect(pushSpy).toHaveBeenCalled();

      cacheSpy.mockRestore();
      delPatternSpy.mockRestore();
      pushSpy.mockRestore();
      emitNotifSpy.mockRestore();
      emitHistorySpy.mockRestore();
      loggerErrSpy.mockRestore();
    });

    it("anularReemplazo invalida caché y notifica sin revertir ante fallo Push", async () => {
      const cacheSpy = vi.spyOn(dashboardService, "invalidateDashboardCache").mockResolvedValue(undefined);
      const delPatternSpy = vi.spyOn(redisConfig, "delPattern").mockResolvedValue(undefined as never);
      const pushSpy = vi.spyOn(notificationService, "sendWebPush").mockRejectedValue(new Error("Push down"));
      const emitNotifSpy = vi.spyOn(socketService, "emitPortalNotification").mockImplementation(() => {});
      const emitHistorySpy = vi.spyOn(socketService, "emitHistoryUpdate").mockImplementation(() => {});
      const loggerErrSpy = vi.spyOn(logger, "error").mockImplementation(() => logger);

      const annulledDoc = {
        _id: "rep-an",
        status: "ANULADO",
        servicio: "URG",
        id_entrante: "staff-an",
        tipo_turno: "DIURNO",
        fecha_inicio: new Date("2026-09-01T00:00:00.000Z"),
        fecha_termino: new Date("2026-09-05T00:00:00.000Z"),
      };
      (Reemplazo.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue(annulledDoc);

      const res = await replacementService.anularReemplazo("rep-an");
      expect(res).toEqual(annulledDoc);
      expect(cacheSpy).toHaveBeenCalledWith("URG");
      expect(emitHistorySpy).toHaveBeenCalledWith("annul", "rep-an");
      expect(emitNotifSpy).toHaveBeenCalledWith(
        "staff-an",
        expect.objectContaining({ title: "Turno anulado" }),
      );

      await new Promise((r) => setTimeout(r, 20));
      expect(pushSpy).toHaveBeenCalled();

      cacheSpy.mockRestore();
      delPatternSpy.mockRestore();
      pushSpy.mockRestore();
      emitNotifSpy.mockRestore();
      emitHistorySpy.mockRestore();
      loggerErrSpy.mockRestore();
    });
  });

  describe("obtenerHistorialStaff() - caché y getCleanBodyForDiff()", () => {
    it("retorna historial desde caché si existe", async () => {
      const getSpy = vi.spyOn(redisConfig, "get").mockResolvedValue([{ _id: "cached-h" }]);
      const res = await replacementService.obtenerHistorialStaff("u1");
      expect(res).toEqual([{ _id: "cached-h" }]);
      getSpy.mockRestore();
    });

    it("getCleanBodyForDiff filtra solo campos válidos del schema", () => {
      const schemaRef = Reemplazo as unknown as { schema?: { paths: Record<string, unknown> } };
      const origSchema = schemaRef.schema;
      schemaRef.schema = { paths: { servicio: {}, motivo: {} } };

      const clean = getCleanBodyForDiff({ servicio: "UCI", motivo: "LM", evil: "drop" });
      expect(clean).toEqual({ servicio: "UCI", motivo: "LM" });

      schemaRef.schema = origSchema;
    });
  });

  describe("sustituir() - validaciones adicionales", () => {
    it("lanza error si falta nuevo_entrante.id_entrante", async () => {
      const sessionMock = {
        endSession: vi.fn(),
        withTransaction: vi.fn().mockImplementation((cb: () => Promise<void>) => cb()),
      };
      vi.spyOn(mongoose, "startSession").mockResolvedValue(sessionMock as never);
      (Reemplazo.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue({
        _id: "old1",
        status: "INTERRUMPIDO",
      });

      await expect(
        replacementService.sustituir({
          id_registro_a: "old1",
          fecha_corte_a: "2024-06-15",
          nuevo_entrante: {
            id_entrante: "",
            rut_entrante: "98765432-1",
            nombre_entrante: "Maria",
            apellido_entrante: "Lopez",
          },
          datos_base_evento: { fecha_termino_original: "2024-12-31" },
        }),
      ).rejects.toThrow("nuevo funcionario entrante es requerido");
    });

    it("invalida caché de servicio y emite history update al sustituir con fecha futura", async () => {
      const cacheSpy = vi.spyOn(dashboardService, "invalidateDashboardCache").mockResolvedValue(undefined);
      const delPatternSpy = vi.spyOn(redisConfig, "delPattern").mockResolvedValue(undefined as never);
      const emitHistorySpy = vi.spyOn(socketService, "emitHistoryUpdate").mockImplementation(() => {});

      const sessionMock = {
        endSession: vi.fn(),
        withTransaction: vi.fn().mockImplementation((cb: () => Promise<void>) => cb()),
      };
      vi.spyOn(mongoose, "startSession").mockResolvedValue(sessionMock as never);

      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + 10);
      const futureStr = futureDate.toISOString().split("T")[0];

      (Reemplazo.findByIdAndUpdate as ReturnType<typeof vi.fn>).mockResolvedValue({
        _id: "old2",
        status: "EN CURSO",
        servicio: "UCI",
        creado_por: "admin1",
      });
      (Reemplazo as unknown as ReturnType<typeof vi.fn>).mockImplementation(function (this: Record<string, unknown>, data: Record<string, unknown>) {
        Object.assign(this, data);
        this.save = vi.fn().mockResolvedValue({ _id: "new2", status: "PENDIENTE" });
      });

      const res = await replacementService.sustituir({
        id_registro_a: "old2",
        fecha_corte_a: futureStr,
        nuevo_entrante: {
          id_entrante: "u2",
          rut_entrante: "98765432-1",
          nombre_entrante: "Ana",
          apellido_entrante: "Diaz",
        },
        datos_base_evento: {
          id_evento_principal: "ev1",
          id_saliente: "u1",
          rut_saliente: "11111111-1",
          nombre_saliente: "Pedro",
          apellido_saliente: "Gomez",
          tipo_cargo: "TENS",
          tipo_turno: "DIURNO",
          servicio: "UCI",
          fecha_termino_original: "2027-12-31",
        },
      });

      expect(res).toHaveLength(2);
      expect(cacheSpy).toHaveBeenCalledWith("UCI");
      expect(emitHistorySpy).toHaveBeenCalledWith("substitute", "old2");

      cacheSpy.mockRestore();
      delPatternSpy.mockRestore();
      emitHistorySpy.mockRestore();
    });
  });
});
