import { Request, Response } from "express";
import turnTypeService from "../services/turn-type.service";
import { AuthRequest } from "../middleware/authentication.middleware";
import logger from "../config/logger.config";

export const getTurnTypes = async (req: Request, res: Response) => {
  try {
    const all = req.query.all === "true";
    const turnTypes = await turnTypeService.getTurnTypes(all);
    res.json(turnTypes);
  } catch (error: any) {
    logger.error(`[TurnTypeController] Error en getTurnTypes: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al obtener tipos de turno",
    });
  }
};

export const createTurnType = async (req: AuthRequest, res: Response) => {
  try {
    const turnType = await turnTypeService.createTurnType(req.body, req.account!);
    res.status(201).json(turnType);
  } catch (error: any) {
    logger.error(`[TurnTypeController] Error en createTurnType: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al crear tipo de turno",
    });
  }
};

export const updateTurnType = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const turnType = await turnTypeService.updateTurnType(id, req.body, req.account!);
    res.json(turnType);
  } catch (error: any) {
    logger.error(`[TurnTypeController] Error en updateTurnType: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al actualizar tipo de turno",
    });
  }
};

export const deleteTurnType = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const turnType = await turnTypeService.deleteTurnType(id, req.account!);
    res.json({ message: "Tipo de turno desactivado correctamente", turnType });
  } catch (error: any) {
    logger.error(`[TurnTypeController] Error en deleteTurnType: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al eliminar tipo de turno",
    });
  }
};
