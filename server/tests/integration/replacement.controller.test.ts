import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import replacementService from "../../services/replacement.service";
import auditService from "../../services/audit.service";
import socketService from "../../services/socket.service";
import app from "../../app";

// Mock del middleware de autenticación:
// Simulamos un usuario admin autenticado para saltar la validación de JWT y permisos en estas pruebas de integración.
vi.mock("../../middleware/authentication.middleware", () => ({
  default: (req: any, res: any, next: any) => {
    req.staff = { _id: "admin_id", firstName: "TEST", lastName: "ADMIN", roleId: { level: 100 } };
    req.account = { id: "admin_id", name: "TEST ADMIN" };
    next();
  },
  requirePermission: () => (req: any, res: any, next: any) => next(),
}));

// Mock de servicios:
// Aislamos el controlador de la lógica de negocio compleja (Service Layer) y dependencias externas.
vi.mock("../../services/replacement.service");
vi.mock("../../services/audit.service");

// Mock de notificaciones:
// Evitamos el envío real de correos o notificaciones push durante la ejecución de tests.
vi.mock("../../services/notification.service", () => ({
  default: {
    notifyReplacement: vi.fn(),
  },
}));

// Mock de WebSockets:
// Prevenimos intentos de conexión o emisión de eventos socket.io que fallarían sin un servidor real levantado.
vi.mock("../../services/socket.service", () => ({
  default: {
    emitTurnUpdate: vi.fn(),
    emitHistoryUpdate: vi.fn(),
  },
}));

// Mock de Redis:
// Control total sobre el caché para evitar flakiness por timeouts o estado compartido.
vi.mock("../../config/redis.config", () => ({
  get: vi.fn(),
  set: vi.fn(),
  delPattern: vi.fn(),
  // Simular limpieza de caché
}));

// Mock de la validación de período cerrado para evitar consultas a BD
vi.mock("../../middleware/period-lock.middleware", () => ({
  checkPeriodLock: vi.fn().mockResolvedValue(true),
  checkPeriodLockRange: vi.fn().mockResolvedValue(true),
}));

describe("Replacement Controller - Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("POST /api/reemplazos", () => {
    it("debería crear un reemplazo y registrar la auditoría correspondiente", async () => {
      const mockPayload = {
        id_entrante: "507f1f77bcf86cd799439012",
        rut_entrante: "87654321-0",
        nombre_entrante: "PEDRO",
        apellido_entrante: "GOMEZ",
        id_saliente: "507f1f77bcf86cd799439011",
        rut_saliente: "12345678-9",
        nombre_saliente: "JUAN",
        apellido_saliente: "PEREZ",
        motivo: "LICENCIA_MEDICA",
        observaciones: "Licencia médica 15 días",
        tipo_turno: "DIURNO",
        servicio: "MEDICINA",
        fecha_inicio: "2024-01-01",
        fecha_termino: "2024-01-15",
        creado_por: "507f1f77bcf86cd799439013",
      };

      const expectedPayload = {
        ...mockPayload,
        nombre_entrante: "Pedro",
        apellido_entrante: "Gomez",
        nombre_saliente: "Juan",
        apellido_saliente: "Perez",
        fecha_inicio: expect.any(Date),
        fecha_termino: expect.any(Date),
      };

      const mockCreated = {
        _id: "rep_id_123",
        id_negocio: "RP24001",
        ...mockPayload,
      };

      (replacementService.registrar as any).mockResolvedValue(mockCreated);

      const response = await request(app)
        .post("/api/reemplazos")
        .send(mockPayload);

      expect(response.status).toBe(201);

      expect(replacementService.registrar).toHaveBeenCalledWith(expectedPayload);

      // Verificación de Cumplimiento (Compliance):
      // Es crítico asegurar que cada acción de escritura deje un rastro de auditoría.
      expect(auditService.logAction).toHaveBeenCalledWith(
        "CREAR",
        "Reemplazos Activos",
        expect.anything(),
        expect.stringContaining(mockCreated.id_negocio),
        expect.anything(),
        mockCreated._id,
      );


    });
  });

  describe("GET /api/reemplazos", () => {
    it("debería retornar la lista de reemplazos activos paginados", async () => {
      const mockList = [{ id: 1 }, { id: 2 }];
      const mockResult = {
        reemplazos: mockList,
        pagination: { totalItems: 2 },
      };
      (replacementService.obtenerActivosPaginado as any).mockResolvedValue(
        mockResult,
      );

      const response = await request(app).get("/api/reemplazos");

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
    });
  });

  describe("PUT /api/reemplazos/:id", () => {
    it("debería actualizar un reemplazo y registrar auditoría", async () => {
      const mockId = "507f1f77bcf86cd799439011";
      const mockUpdate = {
        fecha_termino: "2024-02-01",
      };
      const expectedUpdate = {
        fecha_termino: expect.any(Date),
      };
      const mockOriginal = {
        _id: mockId,
        fecha_termino: "2024-01-15",
        id_negocio: "RP1",
      };

      (replacementService.obtenerPorId as any).mockResolvedValue(mockOriginal);
      (replacementService.actualizar as any).mockResolvedValue({
        ...mockOriginal,
        ...mockUpdate,
      });

      const response = await request(app)
        .put(`/api/reemplazos/${mockId}`)
        .send(mockUpdate);

      expect(response.status).toBe(200);
      expect(replacementService.actualizar).toHaveBeenCalledWith(
        mockId,
        expectedUpdate,
      );
      expect(auditService.logAction).toHaveBeenCalledWith(
        "MODIFICAR",
        "Reemplazos Activos",
        expect.anything(), // user
        expect.stringContaining("Se modificó el reemplazo"),
        expect.anything(), // body
        mockId,
      );
    });
  });

  describe("PUT /api/reemplazos/finalizar/:id", () => {
    it("debería finalizar un reemplazo y auditar el cambio de estado", async () => {
      const mockId = "507f1f77bcf86cd799439011";
      const mockOriginal = { _id: mockId, status: "ACTIVO", id_negocio: "RP2" };

      (replacementService.obtenerPorId as any).mockResolvedValue(mockOriginal);
      (replacementService.finalizarReemplazo as any).mockResolvedValue({
        ...mockOriginal,
        status: "FINALIZADO",
      });

      const response = await request(app).put(
        `/api/reemplazos/finalizar/${mockId}`,
      );

      expect(response.status).toBe(200);
      expect(auditService.logAction).toHaveBeenCalledWith(
        "FINALIZAR",
        "Reemplazos Activos",
        expect.anything(),
        expect.stringContaining("Se finalizó el reemplazo"),
        null,
        mockId,
      );
    });
  });

  describe("PUT /api/reemplazos/anular/:id", () => {
    it("debería anular un reemplazo (lógica de negocio) y auditar", async () => {
      const mockId = "507f1f77bcf86cd799439011";
      const mockOriginal = { _id: mockId, status: "ACTIVO", id_negocio: "RP3" };

      (replacementService.obtenerPorId as any).mockResolvedValue(mockOriginal);
      (replacementService.anularReemplazo as any).mockResolvedValue({
        ...mockOriginal,
        status: "ANULADO",
      });

      const response = await request(app).put(
        `/api/reemplazos/anular/${mockId}`,
      );

      expect(response.status).toBe(200);
      expect(auditService.logAction).toHaveBeenCalledWith(
        "ANULAR",
        "Reemplazos Activos",
        expect.anything(),
        expect.stringContaining("Se anuló el reemplazo"),
        null,
        mockId,
      );
    });
  });

  describe("POST /api/reemplazos/sustituir", () => {
    it("debería procesar una sustitución compleja y auditar la operación", async () => {
      const mockPayload = {
        id_registro_a: "507f1f77bcf86cd799439011",
        fecha_corte_a: "2024-06-01",
        nuevo_entrante: {
          id_entrante: "507f1f77bcf86cd799439012",
          rut_entrante: "12345678-9",
          nombre_entrante: "New",
          apellido_entrante: "User",
        },
        datos_base_evento: {
          id_evento_principal: "EVT1",
          id_saliente: "507f1f77bcf86cd799439013",
          rut_saliente: "98765432-1",
          nombre_saliente: "Old",
          apellido_saliente: "User",
          tipo_cargo: "TENS",
          tipo_turno: "DIURNO",
          servicio: "UCI",
          fecha_termino_original: "2024-12-31",
        },
      };

      const mockOld = {
        _id: "507f1f77bcf86cd799439011",
        id_negocio: "RP_A",
        nombre_entrante: "UserA",
        apellido_entrante: "LastA",
      };
      const mockNew = {
        _id: "507f1f77bcf86cd799439099",
        nombre_entrante: "New",
        apellido_entrante: "User",
      };

      (replacementService.sustituir as any).mockResolvedValue([
        mockOld,
        mockNew,
      ]);

      const response = await request(app)
        .post("/api/reemplazos/sustituir")
        .send(mockPayload);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        mensaje: "Sustitución procesada exitosamente.",
        registro_anterior: mockOld,
        nuevo_registro: mockNew,
      });

      expect(auditService.logAction).toHaveBeenCalledWith(
        "SUSTITUCION",
        "Reemplazos Activos",
        expect.anything(),
        expect.stringContaining("Se sustituyó el reemplazo"),
        expect.objectContaining({
          datos_base_evento: expect.objectContaining({
            id_evento_principal: "EVT1",
            id_saliente: "507f1f77bcf86cd799439013",
            rut_saliente: "98765432-1",
            nombre_saliente: "Old",
            apellido_saliente: "User",
            tipo_turno: "DIURNO",
            servicio: "UCI",
            fecha_termino_original: expect.any(Date),
          }),
          id_registro_a: "507f1f77bcf86cd799439011",
          fecha_corte_a: expect.any(Date),
          nuevo_entrante: expect.objectContaining({
            id_entrante: "507f1f77bcf86cd799439012",
            rut_entrante: "12345678-9",
            nombre_entrante: "New",
            apellido_entrante: "User",
          }),
        }),
        mockPayload.id_registro_a,
      );
    });
  });

  describe("GET /api/reemplazos/historial-paginado", () => {
    it("debería retornar el historial paginado de reemplazos inactivos", async () => {
      const mockResult = {
        reemplazos: [{ id: "hist1" }],
        pagination: { total: 1 },
      };
      (replacementService.obtenerInactivosPaginados as any).mockResolvedValue(
        mockResult,
      );

      const response = await request(app).get(
        "/api/reemplazos/historial-paginado",
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
    });
  });

  describe("GET /api/reemplazos/:id (Historial Usuario)", () => {
    it("debería retornar el historial de un usuario específico", async () => {
      const mockResult = [{ id: "hist_user_1" }];
      // Usamos un ObjectId válido para asegurar que pase cualquier validación de Mongoose,
      // aunque en la práctica el servicio determina como buscarlo.
      const userId = "507f1f77bcf86cd799439099";

      (replacementService.obtenerHistorialStaff as any).mockResolvedValue(
        mockResult,
      );

      const response = await request(app).get(`/api/reemplazos/${userId}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(mockResult);
    });
  });

  describe("Remediación G-05 (TDD RED)", () => {
    it("GET /api/reemplazos?servicio[$ne]=x debe responder 400", async () => {
      const response = await request(app).get("/api/reemplazos?servicio[$ne]=x");
      expect(response.status).toBe(400);
    });

    it("GET /api/reemplazos?limit=500 debe responder 400", async () => {
      const response = await request(app).get("/api/reemplazos?limit=500");
      expect(response.status).toBe(400);
    });

    it("POST /api/reemplazos responde 201 sin esperar notifyReplacement y no falla si rechaza", async () => {
      const genericNotificationService = (await import("../../services/notification.service")).default;
      (genericNotificationService.notifyReplacement as any).mockRejectedValueOnce(
        new Error("WhatsApp down")
      );
      (replacementService.registrar as any).mockResolvedValue({
        _id: "rep_async_1",
        id_negocio: "RPL-99",
      });
      (auditService.logAction as any).mockResolvedValue(undefined);

      const response = await request(app).post("/api/reemplazos").send({
        id_entrante: "507f1f77bcf86cd799439012",
        rut_entrante: "87654321-0",
        nombre_entrante: "PEDRO",
        apellido_entrante: "GOMEZ",
        id_saliente: "507f1f77bcf86cd799439011",
        rut_saliente: "12345678-9",
        nombre_saliente: "JUAN",
        apellido_saliente: "PEREZ",
        motivo: "LICENCIA_MEDICA",
        tipo_turno: "DIURNO",
        servicio: "MEDICINA",
        fecha_inicio: "2024-01-01",
        fecha_termino: "2024-01-15",
        creado_por: "507f1f77bcf86cd799439013",
      });

      expect(response.status).toBe(201);
    });

    it("PUT /api/reemplazos/:id, /finalizar/:id, /anular/:id y POST /sustituir responden 403 si período está CLOSED", async () => {
      const periodLock = await import("../../middleware/period-lock.middleware");
      (periodLock.checkPeriodLockRange as any).mockImplementation(
        async (_req: any, res: any) => {
          res.status(403).json({ message: "Período cerrado", code: "PERIOD_LOCKED" });
          return false;
        }
      );

      (replacementService.obtenerPorId as any).mockResolvedValue({
        _id: "507f1f77bcf86cd799439011",
        id_entrante: "507f1f77bcf86cd799439012",
        fecha_inicio: "2024-01-01T00:00:00.000Z",
        fecha_termino: "2024-01-15T00:00:00.000Z",
      });

      const r1 = await request(app)
        .put("/api/reemplazos/507f1f77bcf86cd799439011")
        .send({ observaciones: "test" });
      expect(r1.status).toBe(403);

      const r2 = await request(app)
        .put("/api/reemplazos/finalizar/507f1f77bcf86cd799439011")
        .send({});
      expect(r2.status).toBe(403);

      const r3 = await request(app)
        .put("/api/reemplazos/anular/507f1f77bcf86cd799439011")
        .send({});
      expect(r3.status).toBe(403);

      const r4 = await request(app)
        .post("/api/reemplazos/sustituir")
        .send({
          id_registro_a: "507f1f77bcf86cd799439011",
          fecha_corte_a: "2024-01-10",
          nuevo_entrante: {
            id_entrante: "507f1f77bcf86cd799439099",
            rut_entrante: "11223344-5",
            nombre_entrante: "Ana",
            apellido_entrante: "Soto",
          },
          datos_base_evento: {
            id_evento_principal: "RPL-1",
            id_saliente: "507f1f77bcf86cd799439010",
            rut_saliente: "99887766-5",
            nombre_saliente: "Luis",
            apellido_saliente: "Diaz",
            tipo_turno: "DIURNO",
            servicio: "MEDICINA",
            fecha_termino_original: "2024-01-20",
          },
        });
      expect(r4.status).toBe(403);

      // Restaurar comportamiento por defecto para otros tests
      (periodLock.checkPeriodLockRange as any).mockResolvedValue(true);
    });
  });
});
