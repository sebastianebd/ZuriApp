import { describe, it, expect, vi, beforeEach } from "vitest";
import StaffService from "../../services/staff.service";
import Staff, { STAFF_AUDIT_FIELDS } from "../../models/staff.model";
import accountService from "../../services/account.service";
import auditService from "../../services/audit.service";
import socketService from "../../services/socket.service";

vi.mock("../../models/staff.model", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../models/staff.model")>();
  return {
    ...actual,
    default: {
      findOne: vi.fn(),
      findById: vi.fn(),
      find: vi.fn(),
      countDocuments: vi.fn(),
      create: vi.fn(),
    },
  };
});
vi.mock("../../services/account.service");
vi.mock("../../services/audit.service");
vi.mock("../../services/socket.service", () => ({
  default: {
    emitStaffUpdate: vi.fn(),
  },
}));
vi.mock("../../queues/email.queue", () => ({
  emailQueue: {
    add: vi.fn(),
  },
}));

describe("Staff Service - Unit Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("STAFF_AUDIT_FIELDS", () => {
    it("debería incluir contractType en la lista blanca de auditoría", () => {
      expect(STAFF_AUDIT_FIELDS).toContain("contractType");
    });
  });

  describe("getStaffById()", () => {
    it("debería retornar un staff no eliminado por su ID", async () => {
      const mockStaff = { _id: "staff123", firstName: "JUAN" };
      (Staff.findOne as any).mockReturnValue({
        populate: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue(mockStaff),
      });

      const result = await StaffService.getStaffById("staff123");

      expect(Staff.findOne).toHaveBeenCalledWith({ _id: "staff123", isDeleted: false });
      expect(result).toEqual(mockStaff);
    });
  });

  describe("getAllStaff()", () => {
    it("debería retornar todos los staff no eliminados", async () => {
      const mockStaffList = [{ _id: "1" }, { _id: "2" }];
      (Staff.find as any).mockReturnValue({
        populate: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue(mockStaffList),
      });
      (Staff.countDocuments as any).mockResolvedValue(2);

      const result = await StaffService.getAllStaff({ page: 1, limit: 10 });

      expect(Staff.find).toHaveBeenCalledWith({ isDeleted: false });
      expect(result.staff).toEqual(mockStaffList);
    });
  });

  describe("deleteStaff()", () => {
    it("debería realizar borrado lógico (soft delete) y emitir vía socketService", async () => {
      const sessionMock = {
        startTransaction: vi.fn(),
        commitTransaction: vi.fn(),
        abortTransaction: vi.fn(),
        inTransaction: vi.fn().mockReturnValue(true),
        endSession: vi.fn(),
      };
      const mongoose = require("mongoose");
      mongoose.startSession = vi.fn().mockResolvedValue(sessionMock);

      (Staff.findOne as any).mockReturnValue({
        session: vi.fn().mockReturnValue({
          populate: vi.fn().mockResolvedValue({
            _id: "staff123",
            roleId: { level: 0 },
            isDeleted: false,
            save: vi.fn().mockResolvedValue(true),
            toObject: vi.fn().mockReturnThis(),
          }),
        }),
      });
      (accountService.revokeAccount as any).mockResolvedValue(true);

      await StaffService.deleteStaff("staff123", 999, {});

      expect(Staff.findOne).toHaveBeenCalledWith({ _id: "staff123", isDeleted: false });
      expect(accountService.revokeAccount).toHaveBeenCalledWith("staff123", sessionMock);
      expect(socketService.emitStaffUpdate).toHaveBeenCalledWith("delete", "staff123");
    });
  });
});
