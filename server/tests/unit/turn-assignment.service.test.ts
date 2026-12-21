import { describe, it, expect, vi, beforeEach } from "vitest";
import turnAssignmentService from "../../services/turn-assignment.service";
import { TurnAssignmentModel } from "../../models/turn-assignment.model";
import TurnType from "../../models/turn-type.model";
import auditService from "../../services/audit.service";
import notificationService from "../../services/notification.service";
import { AppError } from "../../errors/app-error";

vi.mock("../../models/staff.model");
vi.mock("../../models/turn-assignment.model");
vi.mock("../../models/turn-type.model");
vi.mock("../../services/audit.service");
vi.mock("../../services/notification.service");

vi.mock("../../models/staff.model", async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    default: {
      findById: vi.fn().mockReturnValue({
        populate: vi.fn().mockResolvedValue({ _id: "507f1f77bcf86cd799439011", roleId: { level: 0 } })
      })
    }
  };
});

describe("Turn Assignment Service - Unit Tests (Overlap Logic)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const mockCurrentUser = { id: "admin1", name: "Admin Test" };

  it("debería crear una asignación si no hay solapamiento (happy path)", async () => {
    const payload = {
      staffId: "507f1f77bcf86cd799439011",
      turn_type: "Mañana",
      start_date: "2024-01-01",
      end_date: "2024-12-31"
    };

    const mockTurnType = {
      _id: "turn1",
      nombre: "Mañana",
      toObject: () => ({
        secuencia: [{ day: 1, type: "Work", color: "blue" }]
      })
    };

    (TurnType.findOne as any).mockResolvedValue(mockTurnType);
    (TurnAssignmentModel.findOne as any).mockResolvedValue(null);

    const mockAssignment = {
      _id: "assign1",
      turn_type: "turn1",
      staffId: { _id: "507f1f77bcf86cd799439011", firstName: "Juan", lastName: "Perez" },
      start_date: payload.start_date,
      end_date: payload.end_date,
      toObject: vi.fn().mockReturnValue({ _id: "assign1" }),
      populate: vi.fn().mockResolvedValue(true)
    };
    (TurnAssignmentModel.create as any).mockResolvedValue(mockAssignment);
    (notificationService.notifyShiftAssignment as any).mockResolvedValue(true);

    const result = await turnAssignmentService.createAssignment(payload, mockCurrentUser, 1);

    expect(TurnType.findOne).toHaveBeenCalled();
    expect(TurnAssignmentModel.findOne).toHaveBeenCalled();
    expect(TurnAssignmentModel.create).toHaveBeenCalledWith(expect.objectContaining({
      turn_type: "turn1",
      snapshot_secuencia: [{ day: 1, type: "Work" }]
    }));
    expect(result).toBe(mockAssignment);
  });

  it("debería lanzar 404 si el tipo de turno no existe", async () => {
    (TurnType.findOne as any).mockResolvedValue(null);

    const payload = { staffId: "507f1f77bcf86cd799439011", turn_type: "Inexistente", start_date: "2024-01-01" };
    await expect(turnAssignmentService.createAssignment(payload, mockCurrentUser, 1))
      .rejects.toThrow(AppError);
    await expect(turnAssignmentService.createAssignment(payload, mockCurrentUser, 1))
      .rejects.toMatchObject({ status: 404 });
  });

  it("debería lanzar 409 si existe traslape de asignaciones (overlap)", async () => {
    (TurnType.findOne as any).mockResolvedValue({
      _id: "turn1",
      toObject: () => ({ secuencia: [] })
    });
    
    // Simula solapamiento
    (TurnAssignmentModel.findOne as any).mockResolvedValue({ _id: "overlap123" });

    const payload = { staffId: "507f1f77bcf86cd799439011", turn_type: "Mañana", start_date: "2024-01-01" };
    
    await expect(turnAssignmentService.createAssignment(payload, mockCurrentUser, 1))
      .rejects.toThrow(AppError);
      
    await expect(turnAssignmentService.createAssignment(payload, mockCurrentUser, 1))
      .rejects.toMatchObject({ status: 409 });
  });

  describe("Remediación G-05 (TDD RED)", () => {
    it("rechaza crear TurnAssignment para funcionario HONORARIO (400)", async () => {
      const Staff = (await import("../../models/staff.model")).default;
      (Staff.findById as any).mockReturnValueOnce({
        populate: vi.fn().mockResolvedValue({
          _id: "507f1f77bcf86cd799439011",
          contractType: "HONORARIO",
          isDeleted: false,
          roleId: { level: 0 },
        }),
      });

      const payload = {
        staffId: "507f1f77bcf86cd799439011",
        turn_type: "Mañana",
        start_date: "2024-01-01",
        end_date: "2024-12-31",
      };

      await expect(
        turnAssignmentService.createAssignment(payload, mockCurrentUser, 1),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("rechaza crear TurnAssignment para funcionario con isDeleted: true (404/400)", async () => {
      const Staff = (await import("../../models/staff.model")).default;
      (Staff.findById as any).mockReturnValueOnce({
        populate: vi.fn().mockResolvedValue({
          _id: "507f1f77bcf86cd799439011",
          contractType: "CONTRATA",
          isDeleted: true,
          roleId: { level: 0 },
        }),
      });

      const payload = {
        staffId: "507f1f77bcf86cd799439011",
        turn_type: "Mañana",
        start_date: "2024-01-01",
        end_date: "2024-12-31",
      };

      await expect(
        turnAssignmentService.createAssignment(payload, mockCurrentUser, 1),
      ).rejects.toThrow(AppError);
    });

    it("rechaza updateAssignment cambiando payload.staffId a funcionario con roleId.level >= userRoleLevel (403)", async () => {
      const Staff = (await import("../../models/staff.model")).default;
      (TurnAssignmentModel.findById as any).mockReturnValueOnce({
        populate: vi.fn().mockResolvedValue({
          _id: "assign1",
          staffId: { _id: "oldStaff", roleId: { level: 1 } },
          service: "servOld",
        }),
      });
      (Staff.findById as any).mockReturnValueOnce({
        populate: vi.fn().mockResolvedValue({
          _id: "newStaff",
          contractType: "PLANTA",
          isDeleted: false,
          roleId: { level: 5 },
        }),
      });

      await expect(
        turnAssignmentService.updateAssignment(
          "assign1",
          { staffId: "newStaff" },
          5,
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("invalida caché Dashboard tanto del servicio anterior como del nuevo al reasignar service", async () => {
      const dashboardService = (await import("../../services/dashboard.service")).default;
      const invalidateSpy = vi
        .spyOn(dashboardService, "invalidateDashboardCache")
        .mockResolvedValue(undefined);

      (TurnAssignmentModel.findById as any).mockReturnValueOnce({
        populate: vi.fn().mockResolvedValue({
          _id: "assign1",
          staffId: { _id: "staff1", roleId: { level: 1 } },
          service: "servOld",
          start_date: new Date("2024-01-01"),
          end_date: new Date("2024-01-31"),
        }),
      });
      (TurnAssignmentModel.findOne as any).mockResolvedValueOnce(null);
      (TurnAssignmentModel.findByIdAndUpdate as any).mockReturnValueOnce({
        populate: vi.fn().mockResolvedValue({
          _id: "assign1",
          staffId: { _id: "staff1" },
          service: "servNew",
          start_date: new Date("2024-01-01"),
        }),
      });

      await turnAssignmentService.updateAssignment(
        "assign1",
        { service: "servNew" },
        10,
      );

      expect(invalidateSpy).toHaveBeenCalledWith("servOld");
      expect(invalidateSpy).toHaveBeenCalledWith("servNew");
      invalidateSpy.mockRestore();
    });
  });
});
