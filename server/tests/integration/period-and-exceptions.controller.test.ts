import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  afterEach,
} from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { connect, closeDatabase, clearDatabase } from "../db-helper";
import app from "../../app";
import Period from "../../models/period.model";
import ReportSnapshot from "../../models/report-snapshot.model";
import Staff from "../../models/staff.model";
import Role from "../../models/role.model";
import Position from "../../models/position.model";
import Service from "../../models/service.model";
import TurnType from "../../models/turn-type.model";
import { TurnAssignmentModel } from "../../models/turn-assignment.model";
import { ShiftExceptionModel } from "../../models/shift-exception.model";
import auditService from "../../services/audit.service";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../../constants/audit.constants";

const mockAdminStaffId = new mongoose.Types.ObjectId();
const mockAdminAccountId = new mongoose.Types.ObjectId();

vi.mock("../../middleware/authentication.middleware", () => ({
  default: (req: any, _res: any, next: any) => {
    req.staff = {
      _id: mockAdminStaffId,
      firstName: "ADMIN",
      lastName: "TEST",
      roleId: { level: 100 },
    };
    req.account = {
      id: mockAdminAccountId.toString(),
      name: "ADMIN TEST",
    };
    next();
  },
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));

describe("Period & ShiftExceptions Controller - Integration (G-05)", () => {
  beforeAll(async () => {
    await connect();
  }, 60000);

  afterAll(async () => {
    await closeDatabase();
  }, 30000);

  afterEach(async () => {
    await clearDatabase();
    vi.restoreAllMocks();
  });

  async function seedStaffAndAssignment() {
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
    });
    const turnType = await TurnType.create({
      nombre: "Largo",
      secuencia: [
        { dia: 1, turno_entrada: "08:00", turno_salida: "20:00", es_libre: false, sigla: "L" },
      ],
    });
    const staff = await Staff.create({
      firstName: "Ana",
      lastName: "Silva",
      rut: "12.345.678-9",
      email: "ana.silva@hospital.cl",
      roleId: role._id,
      positionId: position._id,
      contractType: "CONTRATA",
      birthDate: new Date("1990-01-01"),
      address: "Calle 1",
      phone: "+56912345678",
      city: "Punta Arenas",
      department: "Urgencias",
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
    return { staff, assignment, service };
  }

  describe("Shift Exceptions - Period Lock & Anti-NoSQL", () => {
    it("GET /api/shift-exceptions?assignment_id[$ne]=x debe responder 400", async () => {
      const res = await request(app).get(
        "/api/shift-exceptions?assignment_id[$ne]=x",
      );
      expect(res.status).toBe(400);
    });

    it("POST y DELETE /api/shift-exceptions responden 403 en período CLOSED sin excepción", async () => {
      const { staff, assignment } = await seedStaffAndAssignment();
      await Period.create({
        month: 9,
        year: 2026,
        status: "CLOSED",
        unlockedUsers: [],
      });

      const postRes = await request(app).post("/api/shift-exceptions").send({
        assignment_id: assignment._id.toString(),
        date: "2026-09-10T00:00:00.000Z",
        original_type: "L",
        override_type: "N",
        created_by: staff._id.toString(),
      });
      expect(postRes.status).toBe(403);
      expect(postRes.body.code).toBe("PERIOD_LOCKED");

      const existingEx = await ShiftExceptionModel.create({
        assignment_id: assignment._id,
        assignment_model: "TurnAssignment",
        date: new Date("2026-09-12T00:00:00.000Z"),
        original_type: "L",
        override_type: "N",
        created_by: staff._id,
      });

      const delRes = await request(app).delete(
        `/api/shift-exceptions/${existingEx._id.toString()}`,
      );
      expect(delRes.status).toBe(403);
      expect(delRes.body.code).toBe("PERIOD_LOCKED");
    });
  });

  describe("Periods - Close & Exceptions", () => {
    it("PUT /api/periods/close guarda req.staff._id en Period.closedBy y audita con AUDIT_ACTIONS.CIERRE_MES", async () => {
      const auditSpy = vi
        .spyOn(auditService, "logAction")
        .mockResolvedValue(undefined as any);

      const res = await request(app)
        .put("/api/periods/close")
        .send({ month: 8, year: 2026 });

      expect(res.status).toBe(200);
      const saved = await Period.findOne({ month: 8, year: 2026 }).lean();
      expect(saved).toBeTruthy();
      expect(saved?.status).toBe("CLOSED");
      expect(saved?.closedBy?.toString()).toBe(mockAdminStaffId.toString());

      expect(auditSpy).toHaveBeenCalledWith(
        AUDIT_ACTIONS.CIERRE_MES,
        AUDIT_MODULES.PERIODOS,
        expect.anything(),
        expect.any(String),
        expect.anything(),
        expect.any(String),
      );
    });

    it("POST /api/periods/:id/exceptions en período OPEN responde 400 SIN mutar unlockedUsers", async () => {
      const staffId = new mongoose.Types.ObjectId();
      const openPeriod = await Period.create({
        month: 7,
        year: 2026,
        status: "OPEN",
        unlockedUsers: [],
      });

      const res = await request(app)
        .post(`/api/periods/${openPeriod._id.toString()}/exceptions`)
        .send({ userId: staffId.toString() });

      expect(res.status).toBe(400);
      const reloaded = await Period.findById(openPeriod._id).lean();
      expect((reloaded as any).unlockedUsers).toHaveLength(0);
    });

    it("POST /api/periods/:id/exceptions en período CLOSED agrega staffId e invalida ReportSnapshot por staffId", async () => {
      const staffId = new mongoose.Types.ObjectId();
      const closedPeriod = await Period.create({
        month: 6,
        year: 2026,
        status: "CLOSED",
        unlockedUsers: [],
      });
      await ReportSnapshot.create({
        period_id: closedPeriod._id,
        staffId,
        snapshot_data: {},
      });

      const res = await request(app)
        .post(`/api/periods/${closedPeriod._id.toString()}/exceptions`)
        .send({ staffId: staffId.toString() });

      expect(res.status).toBe(200);
      const reloaded = await Period.findById(closedPeriod._id).lean();
      expect((reloaded as any).unlockedUsers.map((id: any) => id.toString())).toContain(
        staffId.toString(),
      );

      const snapshotAfter = await ReportSnapshot.findOne({
        period_id: closedPeriod._id,
        staffId,
      });
      expect(snapshotAfter).toBeNull();
    });

    it("DELETE /api/periods/:id/exceptions/:staffId revoca correctamente", async () => {
      const staffId = new mongoose.Types.ObjectId();
      const closedPeriod = await Period.create({
        month: 5,
        year: 2026,
        status: "CLOSED",
        unlockedUsers: [staffId],
      });

      const res = await request(app).delete(
        `/api/periods/${closedPeriod._id.toString()}/exceptions/${staffId.toString()}`,
      );

      expect(res.status).toBe(200);
      const reloaded = await Period.findById(closedPeriod._id).lean();
      expect((reloaded as any).unlockedUsers).toHaveLength(0);
    });
  });
});
