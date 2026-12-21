import { Request, Response } from "express";
import { AuthRequest } from "../middleware/authentication.middleware";
import logger from "../config/logger.config";
import positionService from "../services/position.service";

export const getPositions = async (req: Request, res: Response) => {
  try {
    const positions = await positionService.getPositions();
    res.status(200).json(positions);
  } catch (error: any) {
    logger.error(`Error in getPositions: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al obtener cargos",
    });
  }
};

export const createPosition = async (req: AuthRequest, res: Response) => {
  try {
    const { name, position_code, estamento, description, isActive } = req.body;
    const position = await positionService.createPosition(
      { name, position_code, estamento, description, isActive },
      req.account,
    );
    res.status(201).json(position);
  } catch (error: any) {
    logger.error(`Error in createPosition: ${error.message}`);
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al crear cargo",
    });
  }
};

export const updatePosition = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { name, position_code, estamento, description, isActive } = req.body;
    const position = await positionService.updatePosition(
      id,
      { name, position_code, estamento, description, isActive },
      req.account,
    );
    res.status(200).json(position);
  } catch (error: any) {
    logger.error(`Error in updatePosition: ${error.message}`);
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al actualizar cargo",
    });
  }
};

export const deletePosition = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const position = await positionService.deletePosition(id, req.account);
    res.status(200).json({ success: true, position });
  } catch (error: any) {
    logger.error(`Error in deletePosition: ${error.message}`);
    const statusCode = error.statusCode || 400;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al eliminar cargo",
    });
  }
};
