import { describe, it, expect, beforeEach, vi } from "vitest";

import RoleService from "../../../services/role.service";
import Role from "../../../models/role.model";
import auditService from "../../../services/audit.service";

vi.mock("../../../models/role.model");
vi.mock("../../../services/audit.service");

describe("RoleService - AC-1: Role Creation, Update & RBAC Hierarchy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Creation", () => {
    it("throws error when hasSystemAccess is true but permissions array is empty", async () => {
      const payload = {
        name: "Empty Admin",
        code: "EMPTY_ADMIN",
        level: 10,
        hasSystemAccess: true,
        permissions: [],
      };

      await expect(RoleService.createRole(payload, {}, 100)).rejects.toThrow(
        "Roles with system access must have at least 1 permission",
      );
    });

    it("succeeds when hasSystemAccess is true and permissions has at least 1 item", async () => {
      const payload = {
        name: "Valid Admin",
        code: "VALID_ADMIN",
        level: 10,
        hasSystemAccess: true,
        permissions: ["users.view"],
      };

      vi.mocked(Role.create).mockResolvedValue(payload as any);

      const result = await RoleService.createRole(payload, {}, 100);
      expect(result.name).toBe("Valid Admin");
      expect(Role.create).toHaveBeenCalledWith(payload);
    });

    it("succeeds when hasSystemAccess is false regardless of permissions", async () => {
      const payload = {
        name: "TENS",
        code: "TENS",
        level: 0,
        hasSystemAccess: false,
        permissions: [],
      };

      vi.mocked(Role.create).mockResolvedValue(payload as any);

      const result = await RoleService.createRole(payload, {}, 100);
      expect(result.name).toBe("TENS");
      expect(Role.create).toHaveBeenCalledWith(payload);
    });

    it("rejects with 403 when actor with level 50 tries to create role with level >= 50", async () => {
      await expect(
        RoleService.createRole(
          { name: "Equal", code: "EQ", level: 50, hasSystemAccess: false, permissions: [] },
          {},
          50,
        ),
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        RoleService.createRole(
          { name: "Super", code: "SUP", level: 100, hasSystemAccess: true, permissions: ["*"] },
          {},
          50,
        ),
      ).rejects.toMatchObject({ status: 403 });
    });
  });

  describe("Update (Immutability & RBAC Hierarchy)", () => {
    it("throws error if attempting to change hasSystemAccess value", async () => {
      const existingRole = {
        _id: "123",
        name: "Valid Admin",
        code: "VALID_ADMIN",
        level: 10,
        hasSystemAccess: true,
        permissions: ["users.view"],
      };

      vi.mocked(Role.findOne).mockResolvedValue(existingRole as any);

      const updatePayload = {
        hasSystemAccess: false,
      };

      await expect(
        RoleService.updateRole("123", updatePayload, {}, 100),
      ).rejects.toThrow(
        "The field hasSystemAccess is immutable and cannot be changed after creation",
      );
      expect(Role.findOne).toHaveBeenCalledWith({ _id: "123", deleted_at: null });
    });

    it("succeeds if hasSystemAccess is omitted or identical", async () => {
      const existingRole = {
        _id: "123",
        name: "Valid Admin",
        code: "VALID_ADMIN",
        level: 10,
        hasSystemAccess: true,
        permissions: ["users.view"],
        save: vi.fn().mockResolvedValue(true),
        toObject: vi.fn().mockReturnThis(),
      };

      vi.mocked(Role.findOne).mockResolvedValue(existingRole as any);

      const updatePayload = {
        name: "Super Admin",
      };

      await RoleService.updateRole("123", updatePayload, {}, 100);
      expect(existingRole.name).toBe("Super Admin");
      expect(existingRole.save).toHaveBeenCalled();
    });

    it("rejects with 403 when actor level 50 edits a role with level >= 50 or escalates level to >= 50", async () => {
      vi.mocked(Role.findOne).mockResolvedValue({
        _id: "123",
        name: "Peer Role",
        level: 50,
        hasSystemAccess: true,
      } as any);

      await expect(
        RoleService.updateRole("123", { name: "Hacked" }, {}, 50),
      ).rejects.toMatchObject({ status: 403 });

      vi.mocked(Role.findOne).mockResolvedValue({
        _id: "124",
        name: "Lower Role",
        level: 10,
        hasSystemAccess: true,
      } as any);

      await expect(
        RoleService.updateRole("124", { level: 100 }, {}, 50),
      ).rejects.toMatchObject({ status: 403 });
    });
  });

  describe("Delete (Soft-delete & RBAC Hierarchy)", () => {
    it("rejects with 403 when actor level 50 tries to delete a role with level >= 50", async () => {
      vi.mocked(Role.findOne).mockResolvedValue({
        _id: "123",
        name: "High Role",
        level: 50,
      } as any);

      await expect(
        RoleService.deleteRole("123", {}, 50),
      ).rejects.toMatchObject({ status: 403 });
      expect(Role.findOne).toHaveBeenCalledWith({ _id: "123", deleted_at: null });
    });
  });
});
