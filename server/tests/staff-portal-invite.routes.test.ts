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
import request from "supertest";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import app from "../app";
import { connect, closeDatabase, clearDatabase } from "./db-helper";
import Staff from "../models/staff.model";
import Account from "../models/account.model";
import Role from "../models/role.model";
import Position from "../models/position.model";
import redis from "../config/redis.config";
import notificationService from "../services/notification.service";

describe("POST /api/staff/:id/send-portal-invite - Integration", () => {
  const originalEnv = { ...process.env };
  const ACCESS_SECRET = "test_access_token_secret_123456";
  const redisStore = new Map<string, string>();

  let positionId: mongoose.Types.ObjectId;
  let adminToken: string;
  let noPermToken: string;
  let lowLevelToken: string;
  let targetStaffId: string;
  let equalLevelStaffId: string;
  let inactiveStaffId: string;
  let deletedStaffId: string;

  const signAccessToken = (accountId: string) =>
    jwt.sign({ id: accountId }, ACCESS_SECRET, { expiresIn: "1h" });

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
    process.env.ACCESS_TOKEN_SECRET = ACCESS_SECRET;
    process.env.CLIENT_URL = "https://app.zuriapp.cl";

    // Simular SET NX EX real en memoria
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

    vi.mocked(redis.del).mockImplementation(
      (async (key: string) => {
        redisStore.delete(key);
        return 1;
      }) as unknown as typeof redis.del,
    );

    const position = await Position.create({
      name: "Enfermero/a",
      position_code: "ENF",
      estamento: "PROFESIONAL",
      isActive: true,
    });
    positionId = position._id as mongoose.Types.ObjectId;

    const coordRole = await Role.create({
      name: "Coordinador",
      code: "COORD",
      level: 50,
      permissions: ["users.update", "users.view"],
      hasSystemAccess: true,
    });

    const viewerRole = await Role.create({
      name: "Visualizador",
      code: "VIEWER",
      level: 50,
      permissions: ["users.view"],
      hasSystemAccess: true,
    });

    const juniorRole = await Role.create({
      name: "Asistente",
      code: "ASSIST",
      level: 10,
      permissions: ["users.update"],
      hasSystemAccess: true,
    });

    const staffRole = await Role.create({
      name: "Funcionario",
      code: "STAFF",
      level: 10,
      permissions: [],
      hasSystemAccess: false,
    });

    const coordStaff = await Staff.create({
      rut: "11.111.111-1",
      firstName: "Carlos",
      lastName: "Coord",
      birthDate: new Date("1985-05-01"),
      address: "Av. 1",
      phone: "+56911111111",
      email: "coord@hospital.cl",
      city: "Santiago",
      contractType: "PLANTA",
      isActive: true,
      isDeleted: false,
      roleId: coordRole._id,
      positionId,
    });
    const coordAccount = await Account.create({
      staffId: coordStaff._id,
      rut: coordStaff.rut,
      isActive: true,
    });
    adminToken = signAccessToken(coordAccount._id.toString());

    const viewerStaff = await Staff.create({
      rut: "12.222.222-2",
      firstName: "Valeria",
      lastName: "Viewer",
      birthDate: new Date("1987-06-01"),
      address: "Av. 2",
      phone: "+56922222222",
      email: "viewer@hospital.cl",
      city: "Santiago",
      contractType: "PLANTA",
      isActive: true,
      isDeleted: false,
      roleId: viewerRole._id,
      positionId,
    });
    const viewerAccount = await Account.create({
      staffId: viewerStaff._id,
      rut: viewerStaff.rut,
      isActive: true,
    });
    noPermToken = signAccessToken(viewerAccount._id.toString());

    const juniorStaff = await Staff.create({
      rut: "13.333.333-3",
      firstName: "Jorge",
      lastName: "Junior",
      birthDate: new Date("1990-07-01"),
      address: "Av. 3",
      phone: "+56933333333",
      email: "junior@hospital.cl",
      city: "Santiago",
      contractType: "CONTRATA",
      isActive: true,
      isDeleted: false,
      roleId: juniorRole._id,
      positionId,
    });
    const juniorAccount = await Account.create({
      staffId: juniorStaff._id,
      rut: juniorStaff.rut,
      isActive: true,
    });
    lowLevelToken = signAccessToken(juniorAccount._id.toString());

    const target = await Staff.create({
      rut: "14.444.444-4",
      firstName: "Paula",
      lastName: "Honorario",
      birthDate: new Date("1993-08-01"),
      address: "Av. 4",
      phone: "+56944444444",
      email: "paula@hospital.cl",
      city: "Santiago",
      contractType: "HONORARIO",
      isActive: true,
      isDeleted: false,
      roleId: staffRole._id,
      positionId,
    });
    targetStaffId = target._id.toString();

    const equalTarget = await Staff.create({
      rut: "15.555.555-5",
      firstName: "Mateo",
      lastName: "Par",
      birthDate: new Date("1988-09-01"),
      address: "Av. 5",
      phone: "+56955555555",
      email: "mateo@hospital.cl",
      city: "Santiago",
      contractType: "PLANTA",
      isActive: true,
      isDeleted: false,
      roleId: coordRole._id,
      positionId,
    });
    equalLevelStaffId = equalTarget._id.toString();

    const inactive = await Staff.create({
      rut: "16.666.666-6",
      firstName: "Inactivo",
      lastName: "Test",
      birthDate: new Date("1991-01-01"),
      address: "Av. 6",
      phone: "+56966666666",
      email: "inactivo@hospital.cl",
      city: "Santiago",
      contractType: "HONORARIO",
      isActive: false,
      isDeleted: false,
      roleId: staffRole._id,
      positionId,
    });
    inactiveStaffId = inactive._id.toString();

    const deleted = await Staff.create({
      rut: "17.777.777-7",
      firstName: "Eliminado",
      lastName: "Test",
      birthDate: new Date("1991-01-01"),
      address: "Av. 7",
      phone: "+56977777777",
      email: "eliminado@hospital.cl",
      city: "Santiago",
      contractType: "HONORARIO",
      isActive: true,
      isDeleted: true,
      roleId: staffRole._id,
      positionId,
    });
    deletedStaffId = deleted._id.toString();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("retorna 403 si el solicitante no tiene permiso users.update", async () => {
    const res = await request(app)
      .post(`/api/staff/${targetStaffId}/send-portal-invite`)
      .set("Authorization", `Bearer ${noPermToken}`);

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it("retorna 403 si el solicitante tiene jerarquía igual o inferior al target", async () => {
    const resEqual = await request(app)
      .post(`/api/staff/${equalLevelStaffId}/send-portal-invite`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(resEqual.status).toBe(403);
    expect(resEqual.body.success).toBe(false);

    const resLower = await request(app)
      .post(`/api/staff/${targetStaffId}/send-portal-invite`)
      .set("Authorization", `Bearer ${lowLevelToken}`);

    expect(resLower.status).toBe(403);
    expect(resLower.body.success).toBe(false);
  });

  it("retorna 404 para staff inexistente o eliminado (isDeleted: true)", async () => {
    const missingId = new mongoose.Types.ObjectId().toString();
    const resMissing = await request(app)
      .post(`/api/staff/${missingId}/send-portal-invite`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(resMissing.status).toBe(404);
    expect(resMissing.body.success).toBe(false);

    const resDeleted = await request(app)
      .post(`/api/staff/${deletedStaffId}/send-portal-invite`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(resDeleted.status).toBe(404);
    expect(resDeleted.body.success).toBe(false);
  });

  it("retorna 400 si el staff está inactivo o no tiene teléfono registrado", async () => {
    const res = await request(app)
      .post(`/api/staff/${inactiveStaffId}/send-portal-invite`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);

    await Staff.updateOne(
      { _id: targetStaffId },
      { $set: { phone: "   " } },
    );

    const resNoPhone = await request(app)
      .post(`/api/staff/${targetStaffId}/send-portal-invite`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(resNoPhone.status).toBe(400);
    expect(resNoPhone.body.success).toBe(false);
  });

  it("retorna 200 en happy path y 429 en reenvío inmediato durante cooldown Redis", async () => {
    const inviteSpy = vi.spyOn(notificationService, "sendPortalMagicLink");

    const first = await request(app)
      .post(`/api/staff/${targetStaffId}/send-portal-invite`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      success: true,
      message: "Invitación PWA enviada",
    });
    expect(inviteSpy).toHaveBeenCalledTimes(1);
    expect(inviteSpy).toHaveBeenCalledWith(targetStaffId);

    const second = await request(app)
      .post(`/api/staff/${targetStaffId}/send-portal-invite`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(second.status).toBe(429);
    expect(second.body.success).toBe(false);
    expect(inviteSpy).toHaveBeenCalledTimes(1);
  });
});
