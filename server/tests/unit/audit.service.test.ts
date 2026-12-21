import { describe, it, expect, vi, beforeEach } from "vitest";
import auditService from "../../services/audit.service";
import AuditLog from "../../models/audit.model";
import socketService from "../../services/socket.service";
import { getChileDayRangeUtc } from "../../utils/date.util";

vi.mock("../../services/socket.service", () => ({
  default: {
    emitAuditUpdate: vi.fn(),
  },
}));

// Mock del modelo AuditLog:
// Necesitamos simular tanto los métodos estáticos (find, countDocuments) como los de instancia (save).
// Usamos Object.assign para copiar las propiedades al "this" del mock, imitando el comportamiento del constructor de Mongoose.
vi.mock("../../models/audit.model", () => {
  const mockSave = vi.fn().mockResolvedValue({ _id: "log123" });
  return {
    default: Object.assign(
      vi.fn(function (this: any, data: any) {
        Object.assign(this, data);
        this.save = mockSave;
      }),
      {
        find: vi.fn(),
        countDocuments: vi.fn(),
        create: vi.fn().mockResolvedValue({ _id: "log123" }),
      },
    ),
  };
});

describe("Audit Service - generateDiff", () => {
  it("debería retornar un string vacío si no hay cambios", () => {
    const oldData = { firstName: "JUAN", lastName: "PEREZ" };
    const newData = { firstName: "JUAN", lastName: "PEREZ" };
    // @ts-ignore - probando TDD RED, el 3er parámetro aún no existe en los tipos
    expect(auditService.generateDiff(oldData, newData, "Staff")).toBe("");
  });

  it("debería detectar cambios en campos de tipo string listados en la lista blanca", () => {
    const oldData = { firstName: "JUAN", lastName: "PEREZ" };
    const newData = { firstName: "JUAN", lastName: "SOTO" };
    // @ts-ignore
    expect(auditService.generateDiff(oldData, newData, "Staff")).toBe(
      "lastName: PEREZ -> SOTO",
    );
  });

  it("debería ignorar campos que NO estén en la lista blanca del modelo (fail-safe)", () => {
    // Si agregamos un campo 'tarjeta_credito' o 'secret_token', por defecto se ignora
    const oldData = { firstName: "JUAN", tarjeta_credito: "1234" };
    const newData = { firstName: "JUAN", tarjeta_credito: "5678" };
    // @ts-ignore
    expect(auditService.generateDiff(oldData, newData, "Staff")).toBe("");
  });

  it("debería ignorar claves restringidas como _id, password, etc.", () => {
    // Seguridad y Limpieza: No queremos exponer datos sensibles o técnicos en los logs de auditoría.
    const oldData = { _id: "123", password: "old", firstName: "JUAN" };
    const newData = { _id: "123", password: "new", firstName: "JUAN" };
    // @ts-ignore
    expect(auditService.generateDiff(oldData, newData, "Staff")).toBe("");
  });

  it("debería detectar cambios en fechas", () => {
    const oldDate = new Date("2023-01-01T10:00:00Z");
    const newDate = new Date("2023-01-02T10:00:00Z");
    // 'fecha' isn't a standard field in User, we use TurnType which has 'createdAt' or mock a custom
    // Assuming 'fecha_inicio' in Replacement is auditable
    const oldData = { fecha_inicio: oldDate };
    const newData = { fecha_inicio: newDate };

    // @ts-ignore
    const result = auditService.generateDiff(oldData, newData, "Replacement");
    expect(result).toContain("fecha_inicio:");
    expect(result).toContain("->");
  });

  it("debería manejar valores nulos o indefinidos vs cadenas vacías", () => {
    const oldData = { direccion: null };
    const newData = { direccion: "" };
    // @ts-ignore
    expect(auditService.generateDiff(oldData, newData, "Staff")).toBe("");
  });

  it("debería manejar múltiples cambios simultáneamente", () => {
    const oldData = { firstName: "JUAN", phone: "SANTIAGO" };
    const newData = { firstName: "PEDRO", phone: "VALPARAISO" };
    // @ts-ignore
    const result = auditService.generateDiff(oldData, newData, "Staff");
    expect(result).toBe(
      "firstName: JUAN -> PEDRO, phone: SANTIAGO -> VALPARAISO",
    );
  });
});

describe("Audit Service - logAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("debería crear un registro de auditoría con todos los campos", async () => {
    const mockUser = {
      _id: "user123",
      id: "user123",
      name: "Juan Pérez",
    };

    await auditService.logAction(
      "CREATE",
      "Users",
      mockUser,
      "Created new user",
      { userId: "user456" },
      "record123",
    );

    expect(AuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "CREATE",
        module: "Users",
        accountId: "user123",
        accountName: "Juan Pérez",
        description: "Created new user",
        details: { userId: "user456" },
        resource_id: "record123",
      }),
    );
  });

  it("debería manejar la falta de campos opcionales sin fallar", async () => {
    const mockUser = {
      _id: "user123",
      id: "user123",
      name: "Juan Pérez",
    };

    await auditService.logAction("READ", "Reports", mockUser, "Read report");

    expect(AuditLog).toHaveBeenCalled();
  });

  it("debería manejar cadenas de detalles muy largas", async () => {
    const mockUser = {
      _id: "user123",
      id: "user123",
      name: "Test User",
    };

    const longDetails = "A".repeat(10000);

    await auditService.logAction("UPDATE", "Config", mockUser, longDetails);

    expect(AuditLog).toHaveBeenCalled();
  });

  it("debería manejar caracteres especiales en los detalles (XSS/Injection prevention check)", async () => {
    const mockUser = {
      _id: "user123",
      id: "user123",
      name: "Test User",
    };

    const specialDetails = 'Details with "quotes" and <tags> and & symbols';

    await auditService.logAction("DELETE", "Items", mockUser, specialDetails);

    expect(AuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        description: specialDetails,
      }),
    );
  });

  it("no debería lanzar error si falla el guardado en AuditLog (Graceful Degradation)", async () => {
    // Resiliencia: Si el servicio de auditoría falla (ej. DB caída),
    // no deberíamos interrumpir la operación principal del usuario, aunque idealmente se alertaría.
    const mockUser = {
      _id: "user123",
      id: "user123",
      name: "Test User",
    };

    // Simular fallo en save
    // Para simular el fallo, necesitamos alterar el mock de la instancia
    vi.mocked(AuditLog).mockImplementationOnce(function(this: any, data: any) {
      Object.assign(this, data);
      this.save = vi.fn().mockRejectedValueOnce(new Error("Database error"));
      return this;
    } as any);

    await expect(
      auditService.logAction("CREATE", "Test", mockUser, "Test action"),
    ).resolves.toBeUndefined();
  });

  it("debería delegar la emisión de audit:update a socketService.emitAuditUpdate", async () => {
    const mockUser = {
      id: "user123",
      name: "Juan Pérez",
    };

    await auditService.logAction(
      "CREATE",
      "STAFF",
      mockUser,
      "Creó funcionario",
      { id: "st-1" },
      "st-1",
    );

    expect(socketService.emitAuditUpdate).toHaveBeenCalledWith({
      action: "CREATE",
      module: "STAFF",
      account: "Juan Pérez",
      description: "Creó funcionario",
    });
  });
});

describe("Audit Service - getLogs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("debería retornar logs paginados con parámetros por defecto", async () => {
    const mockLogs = [
      { _id: "log1", action: "CREATE", module: "Users" },
      { _id: "log2", action: "UPDATE", module: "Users" },
    ];

    (AuditLog.find as any).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(mockLogs),
    });
    (AuditLog.countDocuments as any).mockResolvedValue(2);

    const result = await auditService.getLogs();

    expect(result.logs).toEqual(mockLogs);
    expect(result.totalDocs).toBe(2);
    expect(result.currentPage).toBe(1);
    expect(result.totalPages).toBe(1);
  });

  it("debería filtrar por módulo", async () => {
    (AuditLog.find as any).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    });
    (AuditLog.countDocuments as any).mockResolvedValue(0);

    await auditService.getLogs({ module: "Users" });

    expect(AuditLog.find).toHaveBeenCalledWith(
      expect.objectContaining({ module: "USERS" }),
    );
  });

  it("debería filtrar por acción", async () => {
    (AuditLog.find as any).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    });
    (AuditLog.countDocuments as any).mockResolvedValue(0);

    await auditService.getLogs({ action: "CREATE" });

    expect(AuditLog.find).toHaveBeenCalledWith(
      expect.objectContaining({ action: "CREATE" }),
    );
  });

  it("debería filtrar por rango de fechas", async () => {
    (AuditLog.find as any).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    });
    (AuditLog.countDocuments as any).mockResolvedValue(0);

    await auditService.getLogs({
      startDate: "2024-01-01",
      endDate: "2024-12-31",
    });

    const expectedStart = getChileDayRangeUtc("2024-01-01").start;
    const expectedEnd = getChileDayRangeUtc("2024-12-31").end;

    expect(AuditLog.find).toHaveBeenCalledWith(
      expect.objectContaining({
        created_at: {
          $gte: expectedStart,
          $lte: expectedEnd,
        },
      }),
    );
  });

  it("debería aplicar rango de día Chile (America/Santiago) en horario de invierno", async () => {
    (AuditLog.find as any).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    });
    (AuditLog.countDocuments as any).mockResolvedValue(0);

    await auditService.getLogs({
      startDate: "2024-07-15",
      endDate: "2024-07-15",
    });

    const { start, end } = getChileDayRangeUtc("2024-07-15");
    expect(AuditLog.find).toHaveBeenCalledWith(
      expect.objectContaining({
        created_at: {
          $gte: start,
          $lte: end,
        },
      }),
    );
  });

  it("debería manejar la paginación correctamente", async () => {
    (AuditLog.find as any).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    });
    (AuditLog.countDocuments as any).mockResolvedValue(100);

    const result = await auditService.getLogs({}, 2, 10);

    expect(result.currentPage).toBe(2);
    expect(result.totalPages).toBe(10);
  });

  it("debería ignorar filtros con valor vacío", async () => {
    (AuditLog.find as any).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    });
    (AuditLog.countDocuments as any).mockResolvedValue(0);

    await auditService.getLogs({ module: "", action: "" });

    expect(AuditLog.find).toHaveBeenCalledWith({});
  });
});

describe("Audit Service - generateDiff (Casos Adicionales)", () => {
  it("debería manejar cambios en objetos anidados", () => {
    // Si agregamos un mock model para probar fields
    const oldData = { detalles: { theme: "dark", lang: "es" } };
    const newData = { detalles: { theme: "light", lang: "es" } };
    // @ts-ignore (We will add 'detalles' to User white-list temporarily for the test, or 'config' if exists)
    // We will just use 'secuencia' which is an object/array in TurnType
    const result = auditService.generateDiff({ descripcion: oldData.detalles }, { descripcion: newData.detalles }, "TurnType");
    expect(result).toContain("descripcion:");
  });

  it("debería manejar cambios en arrays (secuencia)", () => {
    const oldData = {
      secuencia: [
        {
          dia: 1,
          sigla: "D",
          turno_entrada: "08:00",
          turno_salida: "16:00",
          es_libre: false,
        },
      ],
    };
    const newData = {
      secuencia: [
        {
          dia: 1,
          sigla: "N",
          turno_entrada: "20:00",
          turno_salida: "08:00",
          es_libre: false,
        },
      ],
    };
    // @ts-ignore
    const result = auditService.generateDiff(oldData, newData, "TurnType");
    expect(result).toContain("Día 1:");
    expect(result).toContain("Sigla:");
  });

  it("debería retornar string vacío para inputs nulos/indefinidos", () => {
    // @ts-ignore
    expect(auditService.generateDiff(null, { firstName: "test" }, "Staff")).toBe("");
    // @ts-ignore
    expect(auditService.generateDiff({ firstName: "test" }, null, "Staff")).toBe("");
  });
});
