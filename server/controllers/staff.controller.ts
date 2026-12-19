import { Request, Response, NextFunction } from 'express';
import staffService from '../services/staff.service';
import logger from '../config/logger.config';
import { AuthRequest } from "../middleware/authentication.middleware";

export const createStaff = async (req: AuthRequest, res: Response) => {
  try {
    const userRoleLevel = req.staff?.roleId?.level || 0;
    const staff = await staffService.onboardStaff(req.body, userRoleLevel, req.account);
    res.status(201).json(staff);
  } catch (error: any) {
    logger.error(`Error in createStaff: ${error.message}`);
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ success: false, message: error.message || "Error al crear staff" });
  }
};

export const updateStaff = async (req: AuthRequest, res: Response) => {
  try {
    const userRoleLevel = req.staff?.roleId?.level || 0;
    const staff = await staffService.updateStaff(req.params.id, req.body, userRoleLevel, req.account);
    res.status(200).json(staff);
  } catch (error: any) {
    logger.error(`Error in updateStaff: ${error.message}`);
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ success: false, message: error.message || "Error al actualizar staff" });
  }
};

export const deleteStaff = async (req: AuthRequest, res: Response) => {
  try {
    const userRoleLevel = req.staff?.roleId?.level || 0;
    const staff = await staffService.deleteStaff(req.params.id, userRoleLevel, req.account);
    res.status(200).json(staff);
  } catch (error: any) {
    logger.error(`Error in deleteStaff: ${error.message}`);
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ success: false, message: error.message || "Error al eliminar staff" });
  }
};

export const getStaffById = async (req: Request, res: Response) => {
  try {
    const staff = await staffService.getStaffById(req.params.id);
    if (!staff) {
      return res.status(404).json({ success: false, message: 'Staff no encontrado' });
    }
    res.status(200).json(staff);
  } catch (error: any) {
    logger.error(`Error in getStaffById: ${error.message}`);
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ success: false, message: error.message || "Error al obtener staff" });
  }
};

export const getAllStaff = async (req: AuthRequest, res: Response) => {
  try {
    const userRoleLevel = req.staff?.roleId?.level || 0;

    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 10;
    const search = (req.query.search as string) || "";
    const rut = (req.query.rut as string) || "";
    const roleId = (req.query.roleId as string) || "";
    const positionId = (req.query.positionId as string) || "";
    const isActiveQuery = req.query.isActive as string;
    let isActive: boolean | undefined = undefined;
    if (isActiveQuery === 'true') isActive = true;
    else if (isActiveQuery === 'false') isActive = false;

    const result = await staffService.getAllStaff({
      search,
      rut,
      roleId,
      positionId,
      isActive,
      page,
      limit,
      userRoleLevel,
    });

    res.json(result);
  } catch (error: any) {
    logger.error(`Error in getAllStaff: ${error.message}`);
    const statusCode = error.statusCode || error.status || 500;
    res.status(statusCode).json({ success: false, message: error.message || "Error al obtener staff" });
  }
};

export const sendPortalInvite = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userRoleLevel = req.staff?.roleId?.level || 0;
    await staffService.sendPortalInvite(req.params.id, userRoleLevel);
    res.status(200).json({
      success: true,
      message: "Invitación PWA enviada",
    });
  } catch (error: unknown) {
    next(error);
  }
};

