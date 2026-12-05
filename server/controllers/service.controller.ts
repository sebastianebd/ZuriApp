import { Request, Response } from "express";
import serviceService from "../services/service.service";
import { AuthRequest } from "../middleware/authentication.middleware";
import logger from "../config/logger.config";

export const getServices = async (req: Request, res: Response) => {
  try {
    const services = await serviceService.getServices();
    res.json(services);
  } catch (error: any) {
    logger.error(`[ServiceController] Error en getServices: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al obtener servicios",
    });
  }
};

export const createService = async (req: AuthRequest, res: Response) => {
  try {
    const service = await serviceService.createService(req.body, req.account!);
    res.status(201).json(service);
  } catch (error: any) {
    logger.error(`[ServiceController] Error en createService: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al crear servicio",
    });
  }
};

export const updateService = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const service = await serviceService.updateService(id, req.body, req.account!);
    res.json(service);
  } catch (error: any) {
    logger.error(`[ServiceController] Error en updateService: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al actualizar servicio",
    });
  }
};

export const deleteService = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const service = await serviceService.deleteService(id, req.account!);
    res.status(200).json(service);
  } catch (error: any) {
    logger.error(`[ServiceController] Error en deleteService: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al eliminar servicio",
    });
  }
};

export const updateServiceStaffingHandler = async (
  req: AuthRequest,
  res: Response,
) => {
  try {
    const { id } = req.params;
    const staffId = req.staff?._id?.toString();
    const role = req.staff?.roleId;

    const service = await serviceService.updateServiceStaffing(
      id,
      req.body,
      { staffId, role },
      req.account!,
    );

    return res.status(200).json({
      success: true,
      message: "Dotación y umbrales actualizados exitosamente",
      data: service,
    });
  } catch (error: any) {
    logger.error(
      `[ServiceController] Error en updateServiceStaffingHandler: ${error.message}`,
    );
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json({
      success: false,
      message: error.message || "Error al actualizar dotación del servicio",
    });
  }
};
