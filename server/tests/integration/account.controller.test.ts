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
import Staff from "../../models/staff.model";
import Account from "../../models/account.model";
import Role from "../../models/role.model";
import Position from "../../models/position.model";
import { emailQueue } from "../../queues/email.queue";
import socketService from "../../services/socket.service";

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
      name: `${currentAuthUser.firstName ?? "User"} ${currentAuthUser.lastName ?? "Test"}`,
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

vi.mock("../../queues/email.queue", () => ({
  emailQueue: {
    name: "emailQueue",
    add: vi.fn().mockResolvedValue({ id: "job-1" }),
  },
}));

vi.mock("@bull-board/api", () => ({
  createBullBoard: vi.fn(),
}));

vi.mock("@bull-board/api/bullMQAdapter", () => ({
  BullMQAdapter: class {
    setFormatter() {}
  },
}));

vi.mock("../../services/socket.service", () => ({
  default: {
    emitAccountSuspended: vi.fn(),
    emitDashboardInvalidated: vi.fn(),
    emitTurnUpdate: vi.fn(),
    emitHistoryUpdate: vi.fn(),
  },
}));

const seedStaffWithAccount = async (options?: {
  roleLevel?: number;
  hasSystemAccess?: boolean;
  isActive?: boolean;
  withPassword?: boolean;
  withAccount?: boolean;
}) => {
  const role = await Role.create({
    name: `Rol ${options?.roleLevel ?? 10}`,
    code: `ROL_${options?.roleLevel ?? 10}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    level: options?.roleLevel ?? 10,
    hasSystemAccess: options?.hasSystemAccess ?? true,
    permissions: [],
  });
  const position = await Position.create({
    name: "Enfermero",
    position_code: `ENF-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    estamento: "PROFESIONAL",
  });
  const staff = await Staff.create({
    firstName: "Ana",
    lastName: "Pérez",
    rut: `12.345.${Math.floor(100 + Math.random() * 899)}-5`,
    email: `ana.${Date.now()}.${Math.random().toString(36).slice(2, 5)}@hospital.cl`,
    phone: "+56912345678",
    address: "Av. Central 100",
    city: "Osorno",
    birthDate: new Date("1990-05-10"),
    roleId: role._id,
    positionId: position._id,
    contractType: "PLANTA",
  });

  let account = null;
  if (options?.withAccount !== false) {
    account = await Account.create({
      staffId: staff._id,
      rut: staff.rut,
      isActive: options?.isActive ?? true,
      password: options?.withPassword === false ? undefined : "hashed-password-placeholder",
    });
  }

  return { role, position, staff, account };
};

describe("Account Controller HTTP Contracts (/api/accounts)", () => {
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
      lastName: "Root",
      roleId: { level: 100, permissions: ["*"] },
    };
  });

  describe("PATCH /api/accounts/:staffId/toggle-status", () => {
    it("200: desactiva una cuenta y preserva el contrato legacy (retorna account sanitizado y emite socket)", async () => {
      const { staff } = await seedStaffWithAccount({ roleLevel: 10, isActive: true });

      const res = await request(app)
        .patch(`/api/accounts/${staff._id.toString()}/toggle-status`)
        .send({ isActive: false });

      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(false);
      expect(res.body.staffId).toBe(staff._id.toString());
      expect(res.body.password).toBeUndefined();
      expect(res.body.refresh_token).toBeUndefined();
      expect(socketService.emitAccountSuspended).toHaveBeenCalledWith(staff._id.toString());

      const updated = await Account.findOne({ staffId: staff._id });
      expect(updated?.isActive).toBe(false);
    });

    it("400: rechaza ObjectId inválido o body inválido vía Zod", async () => {
      const badId = await request(app)
        .patch("/api/accounts/not-an-id/toggle-status")
        .send({ isActive: false });
      expect(badId.status).toBe(400);
      expect(badId.body.success).toBe(false);

      const validId = new mongoose.Types.ObjectId().toString();
      const badBody = await request(app)
        .patch(`/api/accounts/${validId}/toggle-status`)
        .send({ isActive: "no-boolean" });
      expect(badBody.status).toBe(400);
      expect(badBody.body.success).toBe(false);
    });

    it("400: no permite habilitar cuenta pendiente de onboarding (sin contraseña)", async () => {
      const { staff } = await seedStaffWithAccount({
        roleLevel: 10,
        isActive: false,
        withPassword: false,
      });

      const res = await request(app)
        .patch(`/api/accounts/${staff._id.toString()}/toggle-status`)
        .send({ isActive: true });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("401: rechaza petición sin autenticación", async () => {
      currentAuthUser = null;
      const validId = new mongoose.Types.ObjectId().toString();

      const res = await request(app)
        .patch(`/api/accounts/${validId}/toggle-status`)
        .send({ isActive: false });

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it("403: rechaza usuario sin permiso users.update", async () => {
      const { staff } = await seedStaffWithAccount({ roleLevel: 10 });
      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 50, permissions: ["shifts.view"] },
      };

      const res = await request(app)
        .patch(`/api/accounts/${staff._id.toString()}/toggle-status`)
        .send({ isActive: false });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });

    it("403: rechaza violación de jerarquía (req.staff.roleId.level <= target.roleId.level)", async () => {
      const { staff } = await seedStaffWithAccount({ roleLevel: 50 });
      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 50, permissions: ["users.update"] },
      };

      const res = await request(app)
        .patch(`/api/accounts/${staff._id.toString()}/toggle-status`)
        .send({ isActive: false });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });

    it("404: retorna 404 cuando el personal o su cuenta no existen", async () => {
      const fakeId = new mongoose.Types.ObjectId().toString();
      const missingStaff = await request(app)
        .patch(`/api/accounts/${fakeId}/toggle-status`)
        .send({ isActive: false });
      expect(missingStaff.status).toBe(404);
      expect(missingStaff.body.success).toBe(false);

      const { staff } = await seedStaffWithAccount({ roleLevel: 10, withAccount: false });
      const missingAccount = await request(app)
        .patch(`/api/accounts/${staff._id.toString()}/toggle-status`)
        .send({ isActive: false });
      expect(missingAccount.status).toBe(404);
      expect(missingAccount.body.success).toBe(false);
    });
  });

  describe("POST /api/accounts/:staffId/send-reset-link", () => {
    it("200: encola email de reset y preserva contrato legacy { message }", async () => {
      const { staff } = await seedStaffWithAccount({ roleLevel: 10, hasSystemAccess: true });

      const res = await request(app).post(`/api/accounts/${staff._id.toString()}/send-reset-link`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        message: "Enlace de restablecimiento enviado exitosamente",
      });
      expect(emailQueue.add).toHaveBeenCalledTimes(1);
    });

    it("400: rechaza ObjectId inválido y personal sin acceso al sistema", async () => {
      const badId = await request(app).post("/api/accounts/bad-id/send-reset-link");
      expect(badId.status).toBe(400);
      expect(badId.body.success).toBe(false);

      const { staff } = await seedStaffWithAccount({ roleLevel: 10, hasSystemAccess: false });
      const noAccess = await request(app).post(
        `/api/accounts/${staff._id.toString()}/send-reset-link`,
      );
      expect(noAccess.status).toBe(400);
      expect(noAccess.body.success).toBe(false);
    });

    it("401: rechaza sin autenticación", async () => {
      currentAuthUser = null;
      const validId = new mongoose.Types.ObjectId().toString();
      const res = await request(app).post(`/api/accounts/${validId}/send-reset-link`);
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it("403: rechaza sin permiso users.reset_password o jerarquía insuficiente", async () => {
      const { staff } = await seedStaffWithAccount({ roleLevel: 50, hasSystemAccess: true });

      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 80, permissions: ["users.update"] },
      };
      const noPerm = await request(app).post(`/api/accounts/${staff._id.toString()}/send-reset-link`);
      expect(noPerm.status).toBe(403);

      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 40, permissions: ["users.reset_password"] },
      };
      const lowLevel = await request(app).post(
        `/api/accounts/${staff._id.toString()}/send-reset-link`,
      );
      expect(lowLevel.status).toBe(403);
      expect(lowLevel.body.success).toBe(false);
    });

    it("404: retorna 404 cuando el personal o la cuenta no existen", async () => {
      const fakeId = new mongoose.Types.ObjectId().toString();
      const resMissing = await request(app).post(`/api/accounts/${fakeId}/send-reset-link`);
      expect(resMissing.status).toBe(404);
      expect(resMissing.body.success).toBe(false);

      const { staff } = await seedStaffWithAccount({
        roleLevel: 10,
        hasSystemAccess: true,
        withAccount: false,
      });
      const resNoAccount = await request(app).post(
        `/api/accounts/${staff._id.toString()}/send-reset-link`,
      );
      expect(resNoAccount.status).toBe(404);
      expect(resNoAccount.body.success).toBe(false);
    });
  });

  describe("GET /api/accounts/:staffId/status", () => {
    it("200: retorna estado de cuenta existente y pendiente de onboarding (contrato legacy)", async () => {
      const { staff: activeStaff } = await seedStaffWithAccount({
        isActive: true,
        withPassword: true,
      });
      const activeRes = await request(app).get(`/api/accounts/${activeStaff._id.toString()}/status`);
      expect(activeRes.status).toBe(200);
      expect(activeRes.body).toEqual({
        isActive: true,
        isPendingOnboarding: false,
        exists: true,
      });

      const { staff: pendingStaff } = await seedStaffWithAccount({
        isActive: false,
        withPassword: false,
      });
      const pendingRes = await request(app).get(
        `/api/accounts/${pendingStaff._id.toString()}/status`,
      );
      expect(pendingRes.status).toBe(200);
      expect(pendingRes.body).toEqual({
        isActive: false,
        isPendingOnboarding: true,
        exists: true,
      });
    });

    it("200: retorna exists: false cuando el staffId no tiene cuenta asociada", async () => {
      const fakeId = new mongoose.Types.ObjectId().toString();
      const res = await request(app).get(`/api/accounts/${fakeId}/status`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        isActive: false,
        isPendingOnboarding: false,
        exists: false,
      });
    });

    it("400/401/403: valida ObjectId, autenticación y permiso users.update", async () => {
      const badId = await request(app).get("/api/accounts/invalid-id/status");
      expect(badId.status).toBe(400);

      const validId = new mongoose.Types.ObjectId().toString();
      currentAuthUser = null;
      const unauth = await request(app).get(`/api/accounts/${validId}/status`);
      expect(unauth.status).toBe(401);

      currentAuthUser = {
        _id: new mongoose.Types.ObjectId().toString(),
        roleId: { level: 10, permissions: ["shifts.view"] },
      };
      const forbidden = await request(app).get(`/api/accounts/${validId}/status`);
      expect(forbidden.status).toBe(403);
    });
  });
});
