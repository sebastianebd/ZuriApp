import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  afterEach,
  beforeEach,
} from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { connect, closeDatabase, clearDatabase } from "../db-helper";
import app from "../../app";
import Service from "../../models/service.model";
import Position from "../../models/position.model";
import { TurnSigla } from "../../models/turn-sigla.model";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../../constants/audit.constants";
import { AUDIT_WHITELISTS } from "../../config/audit.registry";
import * as redisConfig from "../../config/redis.config";

let currentAuthUser: any = {
  _id: new mongoose.Types.ObjectId().toString(),
  firstName: "Admin",
  lastName: "Test",
  roleId: { level: 100, permissions: ["*"] },
};

vi.mock("../../middleware/authentication.middleware", () => ({
  default: (req: any, res: any, next: any) => {
    if (!currentAuthUser) {
      return res.status(401).json({ success: false, message: "No autenticado" });
    }
    req.staff = currentAuthUser;
    req.account = {
      id: new mongoose.Types.ObjectId().toString(),
      staffId: currentAuthUser._id,
      name: "Admin Test",
    };
    next();
  },
  requirePermission: (permission: string) => (req: any, res: any, next: any) => {
    if (!currentAuthUser) {
      return res.status(401).json({ success: false, message: "No autenticado" });
    }
    if (
      currentAuthUser.roleId?.level === 100 ||
      currentAuthUser.roleId?.permissions?.includes(permission)
    ) {
      return next();
    }
    return res.status(403).json({ success: false, message: "Permiso denegado" });
  },
  requireAdmin: (req: any, res: any, next: any) => {
    if (currentAuthUser?.roleId?.level === 100) return next();
    return res.status(403).json({ success: false, message: "Admin requerido" });
  },
}));

vi.mock("../../config/redis.config", () => ({
  get: vi.fn().mockResolvedValue(null),
  set: vi.fn().mockResolvedValue(undefined),
  del: vi.fn().mockResolvedValue(undefined),
  delPattern: vi.fn().mockResolvedValue(undefined),
  default: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
    del: vi.fn().mockResolvedValue(undefined),
    scanStream: vi.fn(),
  },
}));

vi.mock("../../services/socket.service", () => ({
  default: {
    emitDashboardInvalidated: vi.fn(),
    emitTurnUpdate: vi.fn(),
    emitHistoryUpdate: vi.fn(),
  },
}));

describe("Catalogs (Service, Position, TurnType, TurnSigla) & Audit Registry (G-06)", () => {
  beforeAll(async () => {
    await connect();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    currentAuthUser = {
      _id: new mongoose.Types.ObjectId().toString(),
      firstName: "Admin",
      lastName: "Test",
      roleId: { level: 100, permissions: ["*"] },
    };
  });

  describe("Contratos de Auditoría (audit.constants.ts & audit.registry.ts)", () => {
    it("debe incluir PERIODOS, CIERRE_MES, EXCEPCION_CREADA y EXCEPCION_REVOCADA en audit.constants.ts", () => {
      expect((AUDIT_ACTIONS as any).CIERRE_MES).toBe("CIERRE_MES");
      expect((AUDIT_ACTIONS as any).EXCEPCION_CREADA).toBe("EXCEPCION_CREADA");
      expect((AUDIT_ACTIONS as any).EXCEPCION_REVOCADA).toBe("EXCEPCION_REVOCADA");
      expect((AUDIT_MODULES as any).PERIODOS).toBe("Períodos");
    });

    it("debe registrar Service, TurnAssignment, ShiftException, Period, ReplacementOffer y TurnSigla.descripcion en AUDIT_WHITELISTS", () => {
      expect((AUDIT_WHITELISTS as any).Service).toContain("dotacion_minima");
      expect((AUDIT_WHITELISTS as any).Service).toContain("umbrales_cobertura");
      expect((AUDIT_WHITELISTS as any).TurnSigla).toContain("descripcion");
      expect((AUDIT_WHITELISTS as any).TurnAssignment).toBeDefined();
      expect((AUDIT_WHITELISTS as any).ShiftException).toBeDefined();
      expect((AUDIT_WHITELISTS as any).Period).toBeDefined();
      expect((AUDIT_WHITELISTS as any).ReplacementOffer).toBeDefined();
    });
  });

  describe("DELETE /api/services/:id", () => {
    it("debe responder HTTP 200 con el documento del servicio desactivado (sin colgarse)", async () => {
      const srv = await Service.create({
        nombre: "Urgencia Adulto",
        codigo: "URG-001",
        activo: true,
      });

      const res = await request(app).delete(`/api/services/${srv._id.toString()}`);

      expect(res.status).toBe(200);
      expect(res.body._id).toBe(srv._id.toString());
      expect(res.body.deleted_at).toBeTruthy();
    });
  });

  describe("POST /api/positions - estamento", () => {
    it("debe persistir estamento: 'MEDICO' en MongoDB (sin descartarlo ni caer a 'PROFESIONAL')", async () => {
      const res = await request(app).post("/api/positions").send({
        name: "Médico Cirujano",
        position_code: "MED-CIR",
        estamento: "MEDICO",
        description: "Médico especialista",
        isActive: true,
      });

      expect(res.status).toBe(201);
      expect(res.body.estamento).toBe("MEDICO");

      const saved = await Position.findById(res.body._id);
      expect(saved?.estamento).toBe("MEDICO");
    });
  });

  describe("PATCH /api/services/:id/staffing", () => {
    it("debe rechazar payload inválido con 400", async () => {
      const srv = await Service.create({
        nombre: "Medicina Interna",
        codigo: "MED-001",
        activo: true,
      });

      const res = await request(app)
        .patch(`/api/services/${srv._id.toString()}/staffing`)
        .send({
          dotacion_minima: [{ positionId: "bad-id", minimo_dia: -5, minimo_noche: 0 }],
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("debe rechazar usuario no autorizado con 403", async () => {
      const srv = await Service.create({
        nombre: "Pediatría",
        codigo: "PED-001",
        supervisor: new mongoose.Types.ObjectId(),
        activo: true,
      });

      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 10, permissions: ["shifts.view"] },
      };

      const res = await request(app)
        .patch(`/api/services/${srv._id.toString()}/staffing`)
        .send({
          umbrales_cobertura: { verde: 90, amarillo: 80 },
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });

    it("debe aceptar jefatura válida con 200 e invalidar caché Dashboard", async () => {
      const chiefId = new mongoose.Types.ObjectId();
      const posId = new mongoose.Types.ObjectId();
      const srv = await Service.create({
        nombre: "Cirugía",
        codigo: "CIR-001",
        supervisor: chiefId,
        activo: true,
      });

      currentAuthUser = {
        _id: chiefId.toString(),
        roleId: { level: 10, permissions: ["shifts.view"] },
      };

      const res = await request(app)
        .patch(`/api/services/${srv._id.toString()}/staffing`)
        .send({
          dotacion_minima: [{ positionId: posId.toString(), minimo_dia: 3, minimo_noche: 2 }],
          umbrales_cobertura: { verde: 92, amarillo: 82 },
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(redisConfig.delPattern).toHaveBeenCalledWith(
        `kpi:service:${srv._id.toString()}:*`,
      );
    });
  });

  describe("Contratos de Error (cero fuga de objeto error crudo)", () => {
    it("ningún controlador de catálogos expone la clave 'error' cruda en respuestas 4xx/5xx", async () => {
      const fakeId = new mongoose.Types.ObjectId().toString();

      const r1 = await request(app).put(`/api/services/${fakeId}`).send({ nombre: "Inexistente" });
      expect(r1.status).toBe(404);
      expect(r1.body).not.toHaveProperty("error");

      const r2 = await request(app).delete(`/api/positions/${fakeId}`);
      expect(r2.status).toBe(404);
      expect(r2.body).not.toHaveProperty("error");

      const r3 = await request(app).delete(`/api/turn-types/${fakeId}`);
      expect(r3.status).toBe(404);
      expect(r3.body).not.toHaveProperty("error");

      const r4 = await request(app).delete(`/api/turn-siglas/${fakeId}`);
      expect(r4.status).toBe(404);
      expect(r4.body).not.toHaveProperty("error");
    });
  });
});
