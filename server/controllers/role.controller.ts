import { Request, Response } from 'express';
import { AuthRequest } from '../middleware/authentication.middleware';
import roleService from '../services/role.service';
import logger from '../config/logger.config';

export const getRoles = async (req: Request, res: Response) => {
  try {
    const roles = await roleService.getRoles();
    res.status(200).json(roles);
  } catch (error: any) {
    logger.error(`Error in getRoles: ${error.message}`);
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ success: false, message: error.message || "Error al obtener roles" });
  }
};

export const createRole = async (req: AuthRequest, res: Response) => {
  try {
    const reqRoleLevel = req.staff?.roleId?.level ?? 0;
    const { name, code, level, permissions, hasSystemAccess, description } = req.body;
    const role = await roleService.createRole(
      { name, code, level, permissions, hasSystemAccess, description },
      req.account,
      reqRoleLevel,
    );
    res.status(201).json(role);
  } catch (error: any) {
    logger.error(`Error in createRole: ${error.message}`);
    const statusCode = error.statusCode || error.status || 400;
    res.status(statusCode).json({ success: false, message: error.message || "Error al crear rol" });
  }
};

export const updateRole = async (req: AuthRequest, res: Response) => {
  try {
    const reqRoleLevel = req.staff?.roleId?.level ?? 0;
    const { id } = req.params;
    const { name, code, level, permissions, hasSystemAccess, description } = req.body;
    const role = await roleService.updateRole(
      id,
      { name, code, level, permissions, hasSystemAccess, description },
      req.account,
      reqRoleLevel,
    );
    res.status(200).json(role);
  } catch (error: any) {
    logger.error(`Error in updateRole: ${error.message}`);
    const statusCode = error.statusCode || error.status || 400;
    res.status(statusCode).json({ success: false, message: error.message || "Error al actualizar rol" });
  }
};

export const deleteRole = async (req: AuthRequest, res: Response) => {
  try {
    const reqRoleLevel = req.staff?.roleId?.level ?? 0;
    const { id } = req.params;
    const role = await roleService.deleteRole(id, req.account, reqRoleLevel);
    res.status(200).json({ success: true, role });
  } catch (error: any) {
    logger.error(`Error in deleteRole: ${error.message}`);
    const statusCode = error.statusCode || error.status || 400;
    res.status(statusCode).json({ success: false, message: error.message || "Error al eliminar rol" });
  }
};
