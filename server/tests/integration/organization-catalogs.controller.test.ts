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
import TurnType from "../../models/turn-type.model";
import { TurnSigla } from "../../models/turn-sigla.model";

let currentAuthUser: {
  _id: string;
  firstName?: string;
  lastName?: string;
  roleId: { level: number; permissions: string[] };
} | null = null;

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
  requirePermission: (permission: string) => (_req: any, res: any, next: any) => {
    if (!currentAuthUser) {
      return res.status(401).json({ success: false, message: "No autenticado" });
    }
    if (
      currentAuthUser.roleId.level === 100 ||
      currentAuthUser.roleId.permissions.includes("*") ||
      currentAuthUser.roleId.permissions.includes(permission)
    ) {
      return next();
    }
    return res.status(403).json({ success: false, message: "Permiso denegado" });
  },
  requireAdmin: (_req: any, res: any, next: any) => {
    if (currentAuthUser?.roleId.level === 100) return next();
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
    emitAuditUpdate: vi.fn(),
  },
}));

describe("Organization Catalogs HTTP Contracts (/api/services, /api/positions, /api/turn-types, /api/turn-siglas)", () => {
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

  describe("/api/services (CRUD, soft delete, RBAC, Zod, ObjectId)", () => {
    it("flujo CRUD completo excluye registros con deleted_at != null en GET", async () => {
      const created = await request(app).post("/api/services").send({
        nombre: "cardiologia adulto",
        centro_costo: "CC-100",
        ubicacion: "piso 3",
        email: "cardio@hospital.cl",
        activo: true,
      });
      expect(created.status).toBe(201);
      const serviceId = created.body._id;
      expect(serviceId).toBeDefined();

      const updated = await request(app).put(`/api/services/${serviceId}`).send({
        nombre: "cardiologia intensiva",
        activo: true,
      });
      expect(updated.status).toBe(200);

      const listBefore = await request(app).get("/api/services");
      expect(listBefore.status).toBe(200);
      expect(listBefore.body.some((s: any) => s._id === serviceId)).toBe(true);

      const deleted = await request(app).delete(`/api/services/${serviceId}`);
      expect(deleted.status).toBe(200);
      expect(deleted.body.deleted_at).toBeTruthy();

      const listAfter = await request(app).get("/api/services");
      expect(listAfter.status).toBe(200);
      expect(listAfter.body.some((s: any) => s._id === serviceId)).toBe(false);

      const inDb = await Service.findById(serviceId);
      expect(inDb?.deleted_at).not.toBeNull();
    });

    it("400/401/403/404 en /api/services", async () => {
      const badZod = await request(app).post("/api/services").send({ nombre: "" });
      expect(badZod.status).toBe(400);

      const badId = await request(app).put("/api/services/no-valido").send({ nombre: "Urgencia" });
      expect(badId.status).toBe(400);

      const fakeId = new mongoose.Types.ObjectId().toString();
      const notFoundDel = await request(app).delete(`/api/services/${fakeId}`);
      expect(notFoundDel.status).toBe(404);

      currentAuthUser = null;
      const unauth = await request(app).get("/api/services");
      expect(unauth.status).toBe(401);

      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 10, permissions: ["service.view"] },
      };
      const forbidden = await request(app).post("/api/services").send({ nombre: "Neurología" });
      expect(forbidden.status).toBe(403);
    });
  });

  describe("/api/positions (CRUD, soft delete, RBAC, Zod, ObjectId)", () => {
    it("flujo CRUD completo excluye registros con deleted_at != null en GET", async () => {
      const created = await request(app).post("/api/positions").send({
        name: "kinesiologo clinico",
        position_code: "KIN-01",
        estamento: "PROFESIONAL",
        isActive: true,
      });
      expect(created.status).toBe(201);
      const posId = created.body._id;

      const updated = await request(app).put(`/api/positions/${posId}`).send({
        name: "kinesiologo uci",
        position_code: "KIN-01",
        estamento: "PROFESIONAL",
        description: "soporte respiratorio",
      });
      expect(updated.status).toBe(200);

      const listBefore = await request(app).get("/api/positions");
      expect(listBefore.status).toBe(200);
      expect(listBefore.body.some((p: any) => p._id === posId)).toBe(true);

      const deleted = await request(app).delete(`/api/positions/${posId}`);
      expect(deleted.status).toBe(200);

      const listAfter = await request(app).get("/api/positions");
      expect(listAfter.status).toBe(200);
      expect(listAfter.body.some((p: any) => p._id === posId)).toBe(false);

      const inDb = await Position.findById(posId);
      expect(inDb?.deleted_at).not.toBeNull();
    });

    it("400/401/403/404 en /api/positions", async () => {
      const badZod = await request(app).post("/api/positions").send({
        name: "TENS",
        position_code: "TENS-1",
        estamento: "INVALIDO",
      });
      expect(badZod.status).toBe(400);

      const badId = await request(app).delete("/api/positions/bad-id");
      expect(badId.status).toBe(400);

      const fakeId = new mongoose.Types.ObjectId().toString();
      const notFoundPut = await request(app).put(`/api/positions/${fakeId}`).send({ name: "Nuevo" });
      expect(notFoundPut.status).toBe(404);

      currentAuthUser = null;
      const unauth = await request(app).get("/api/positions");
      expect(unauth.status).toBe(401);

      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 10, permissions: ["position.view"] },
      };
      const forbidden = await request(app).delete(`/api/positions/${fakeId}`);
      expect(forbidden.status).toBe(403);
    });
  });

  describe("/api/turn-types (CRUD, soft delete, RBAC, Zod, ObjectId)", () => {
    const validTurnType = {
      nombre: "cuarto turno",
      cantidad_dias: 4,
      jornada: "MIXTO",
      secuencia: [
        { dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" },
        { dia: 2, turno_entrada: "20:00", turno_salida: "08:00", es_libre: false, sigla: "N" },
        { dia: 3, turno_entrada: null, turno_salida: null, es_libre: true, sigla: "X" },
        { dia: 4, turno_entrada: null, turno_salida: null, es_libre: true, sigla: "X" },
      ],
      activo: true,
    };

    it("flujo CRUD completo excluye registros con deleted_at != null en GET", async () => {
      const created = await request(app).post("/api/turn-types").send(validTurnType);
      expect(created.status).toBe(201);
      const turnTypeId = created.body._id;

      const updated = await request(app).put(`/api/turn-types/${turnTypeId}`).send({
        ...validTurnType,
        nombre: "cuarto turno modificado",
      });
      expect(updated.status).toBe(200);

      const listBefore = await request(app).get("/api/turn-types");
      expect(listBefore.status).toBe(200);
      expect(listBefore.body.some((t: any) => t._id === turnTypeId)).toBe(true);

      const deleted = await request(app).delete(`/api/turn-types/${turnTypeId}`);
      expect(deleted.status).toBe(200);

      const listAfter = await request(app).get("/api/turn-types");
      expect(listAfter.status).toBe(200);
      expect(listAfter.body.some((t: any) => t._id === turnTypeId)).toBe(false);

      const inDb = await TurnType.findById(turnTypeId);
      expect(inDb?.deleted_at).not.toBeNull();
    });

    it("400/401/403/404 en /api/turn-types", async () => {
      const badZod = await request(app).post("/api/turn-types").send({
        nombre: "Vacío",
        cantidad_dias: 0,
        secuencia: [],
      });
      expect(badZod.status).toBe(400);

      const badId = await request(app).put("/api/turn-types/bad-id").send(validTurnType);
      expect(badId.status).toBe(400);

      const fakeId = new mongoose.Types.ObjectId().toString();
      const notFoundPut = await request(app).put(`/api/turn-types/${fakeId}`).send(validTurnType);
      expect(notFoundPut.status).toBe(404);

      currentAuthUser = null;
      const unauth = await request(app).get("/api/turn-types");
      expect(unauth.status).toBe(401);

      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 10, permissions: ["turn-type.view"] },
      };
      const forbidden = await request(app).post("/api/turn-types").send(validTurnType);
      expect(forbidden.status).toBe(403);
    });
  });

  describe("/api/turn-siglas (CRUD, soft delete, RBAC, Zod, ObjectId)", () => {
    it("flujo CRUD completo excluye registros con deleted_at != null en GET", async () => {
      const created = await request(app).post("/api/turn-siglas").send({
        sigla: "m",
        nombre: "mañana",
        descripcion: "turno de mañana",
        color: "#00FF00",
        turno_entrada: "08:00",
        turno_salida: "14:00",
        activo: true,
      });
      expect(created.status).toBe(201);
      const siglaId = created.body._id;
      expect(created.body.sigla).toBe("M");

      const updated = await request(app).put(`/api/turn-siglas/${siglaId}`).send({
        nombre: "mañana extendida",
      });
      expect(updated.status).toBe(200);

      const listBefore = await request(app).get("/api/turn-siglas");
      expect(listBefore.status).toBe(200);
      expect(listBefore.body.some((s: any) => s._id === siglaId)).toBe(true);

      const deleted = await request(app).delete(`/api/turn-siglas/${siglaId}`);
      expect(deleted.status).toBe(200);

      const listAfter = await request(app).get("/api/turn-siglas");
      expect(listAfter.status).toBe(200);
      expect(listAfter.body.some((s: any) => s._id === siglaId)).toBe(false);

      const inDb = await TurnSigla.findById(siglaId);
      expect(inDb?.deleted_at).not.toBeNull();
    });

    it("400/401/403/404 en /api/turn-siglas", async () => {
      const badZod = await request(app).post("/api/turn-siglas").send({
        sigla: "TOOLONG",
        nombre: "Invalida",
        color: "not-hex",
      });
      expect(badZod.status).toBe(400);

      const badId = await request(app).delete("/api/turn-siglas/bad-id");
      expect(badId.status).toBe(400);

      const fakeId = new mongoose.Types.ObjectId().toString();
      const notFoundPut = await request(app)
        .put(`/api/turn-siglas/${fakeId}`)
        .send({ nombre: "NoExiste" });
      expect(notFoundPut.status).toBe(404);

      currentAuthUser = null;
      const unauth = await request(app).get("/api/turn-siglas");
      expect(unauth.status).toBe(401);

      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 10, permissions: ["turn-sigla.view"] },
      };
      const forbidden = await request(app).delete(`/api/turn-siglas/${fakeId}`);
      expect(forbidden.status).toBe(403);
    });
  });
});
