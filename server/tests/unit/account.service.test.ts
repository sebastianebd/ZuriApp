import { describe, it, expect, vi, beforeEach } from "vitest";
import AccountService from "../../services/account.service";
import Account from "../../models/account.model";
import Staff from "../../models/staff.model";
import { emailQueue } from "../../queues/email.queue";
import auditService from "../../services/audit.service";
import socketService from "../../services/socket.service";
import { generateResetToken } from "../../services/auth.service";
import { AUDIT_ACTIONS, AUDIT_MODULES } from "../../constants/audit.constants";

vi.mock("../../models/account.model");
vi.mock("../../models/staff.model");
vi.mock("../../services/audit.service");
vi.mock("../../services/socket.service", () => ({
  default: {
    emitAccountSuspended: vi.fn(),
  },
}));
vi.mock("../../services/auth.service", () => ({
  generateResetToken: vi.fn(),
}));
vi.mock("../../queues/email.queue", () => ({
  emailQueue: {
    add: vi.fn(),
  },
}));

describe("Account Service - Unit Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("createAccountForStaff()", () => {
    it("debería crear una cuenta inactiva SIN llamar emailQueue.add dentro de la sesión y retornar otlEmailPayload", async () => {
      const mockStaff = { _id: "staff123", rut: "111-1", email: "test@test.com", firstName: "Test" };
      const sessionMock = {} as any;
      const createdAccount = { _id: "account1", staffId: "staff123", rut: "111-1", isActive: false };
      (Account.create as any).mockResolvedValue([createdAccount]);

      const result = await AccountService.createAccountForStaff(mockStaff, sessionMock);

      expect(Account.create).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            staffId: "staff123",
            rut: "111-1",
            isActive: false,
          }),
        ]),
        { session: sessionMock },
      );
      expect(emailQueue.add).not.toHaveBeenCalled();
      expect(result).toEqual({
        account: createdAccount,
        otlEmailPayload: expect.objectContaining({
          to: "test@test.com",
          subject: "Tus credenciales de acceso",
          template: "otl-welcome",
          context: expect.objectContaining({
            name: "Test",
            rut: "111-1",
            token: expect.any(String),
            resetLink: expect.stringContaining("/setup-password?token="),
          }),
        }),
      });
    });
  });

  describe("revokeAccount()", () => {
    it("debería realizar un Hard Delete de la cuenta", async () => {
      const sessionMock = {} as any;
      const deleteOneMock = { session: vi.fn().mockResolvedValue(true) };
      (Account.deleteOne as any).mockReturnValue(deleteOneMock);

      await AccountService.revokeAccount("staff123", sessionMock);

      expect(Account.deleteOne).toHaveBeenCalledWith({ staffId: "staff123" });
      expect(deleteOneMock.session).toHaveBeenCalledWith(sessionMock);
    });
  });

  describe("toggleAccountStatus()", () => {
    it("debería lanzar error 403 si reqRoleLevel <= targetRole.level", async () => {
      (Staff.findOne as any).mockReturnValue({
        populate: vi.fn().mockResolvedValue({
          _id: "staff123",
          roleId: { level: 99 },
        }),
      });

      const reqAccount = { id: "admin", name: "admin" };
      await expect(AccountService.toggleAccountStatus("staff123", false, 1, reqAccount))
        .rejects.toThrow(/jerarquía/);
      expect(Staff.findOne).toHaveBeenCalledWith({ _id: "staff123", isDeleted: false });
    });

    it("debería cambiar el estado, nunca retornar password, emitir vía socketService y auditar con constantes", async () => {
      const mockStaff = { _id: "staff123", firstName: "A", lastName: "B", roleId: { level: 1 } };
      (Staff.findOne as any).mockReturnValue({
        populate: vi.fn().mockResolvedValue(mockStaff),
      });
      const mockAccount = {
        _id: "acc1",
        staffId: "staff123",
        rut: "111-1",
        isActive: true,
        password: "$2b$10$secretbcryptpasswordhash",
        save: vi.fn().mockResolvedValue(true),
        toObject: function () {
          return {
            _id: this._id,
            staffId: this.staffId,
            rut: this.rut,
            isActive: this.isActive,
            password: this.password,
          };
        },
      };
      (Account.findOne as any).mockReturnValue({
        select: vi.fn().mockResolvedValue(mockAccount),
      });
      (auditService.generateDiff as any).mockReturnValue("changed");

      const reqAccount = { id: "admin", name: "admin" };
      const result = await AccountService.toggleAccountStatus("staff123", false, 99, reqAccount);

      expect(mockAccount.isActive).toBe(false);
      expect(mockAccount.save).toHaveBeenCalled();
      expect(result).not.toHaveProperty("password");
      expect(result.isActive).toBe(false);
      expect(socketService.emitAccountSuspended).toHaveBeenCalledWith("staff123");
      expect(auditService.logAction).toHaveBeenCalledWith(
        AUDIT_ACTIONS.MODIFICAR,
        AUDIT_MODULES.FUNCIONARIOS,
        reqAccount,
        expect.any(String),
        "changed",
        "acc1",
      );
    });
  });

  describe("sendResetLink()", () => {
    it("debería pasar account._id (NO staff._id) a generateResetToken y auditar con constantes", async () => {
      const mockStaff = {
        _id: "staff123",
        firstName: "Ana",
        lastName: "Silva",
        email: "ana@hospital.cl",
        rut: "12345678-9",
        roleId: { level: 10, hasSystemAccess: true },
      };
      (Staff.findOne as any).mockReturnValue({
        populate: vi.fn().mockResolvedValue(mockStaff),
      });
      (Account.findOne as any).mockResolvedValue({
        _id: "acc999",
        staffId: "staff123",
      });
      (generateResetToken as any).mockResolvedValue({ rawToken: "raw-reset-token" });

      const reqAccount = { id: "admin", name: "admin" };
      await AccountService.sendResetLink("staff123", 100, reqAccount);

      expect(Staff.findOne).toHaveBeenCalledWith({ _id: "staff123", isDeleted: false });
      expect(Account.findOne).toHaveBeenCalledWith({ staffId: "staff123" });
      expect(generateResetToken).toHaveBeenCalledWith("acc999");
      expect(emailQueue.add).toHaveBeenCalledWith(
        "send-welcome-email",
        expect.objectContaining({ to: "ana@hospital.cl", isReset: true }),
      );
      expect(auditService.logAction).toHaveBeenCalledWith(
        AUDIT_ACTIONS.MODIFICAR,
        AUDIT_MODULES.FUNCIONARIOS,
        reqAccount,
        expect.any(String),
        "resetPasswordToken generado",
        "staff123",
      );
    });

    it("debería lanzar 404 si la cuenta asociada al staff no existe", async () => {
      const mockStaff = {
        _id: "staff123",
        firstName: "Ana",
        lastName: "Silva",
        email: "ana@hospital.cl",
        rut: "12345678-9",
        roleId: { level: 10, hasSystemAccess: true },
      };
      (Staff.findOne as any).mockReturnValue({
        populate: vi.fn().mockResolvedValue(mockStaff),
      });
      (Account.findOne as any).mockResolvedValue(null);

      await expect(
        AccountService.sendResetLink("staff123", 100, { id: "admin", name: "admin" }),
      ).rejects.toMatchObject({ status: 404 });
    });
  });
});
