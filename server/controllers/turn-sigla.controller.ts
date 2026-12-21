import { Request, Response } from "express";
import turnSiglaService from "../services/turn-sigla.service";
import { AuthRequest } from "../middleware/authentication.middleware";
import logger from "../config/logger.config";

export const getTurnSiglas = async (req: Request, res: Response) => {
  try {
    const all = req.query.all === "true";
    const siglas = await turnSiglaService.getTurnSiglas(all);
    res.json(siglas);
  } catch (error: any) {
    logger.error(`[TurnSiglaController] Error en getTurnSiglas: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al obtener siglas",
    });
  }
};

export const createTurnSigla = async (req: AuthRequest, res: Response) => {
  try {
    const newSigla = await turnSiglaService.createTurnSigla(req.body, req.account!);
    res.status(201).json(newSigla);
  } catch (error: any) {
    logger.error(`[TurnSiglaController] Error en createTurnSigla: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al crear sigla",
    });
  }
};

export const updateTurnSigla = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const updated = await turnSiglaService.updateTurnSigla(id, req.body, req.account!);
    res.json(updated);
  } catch (error: any) {
    logger.error(`[TurnSiglaController] Error en updateTurnSigla: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al actualizar sigla",
    });
  }
};

export const deleteTurnSigla = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await turnSiglaService.deleteTurnSigla(id, req.account!);
    res.json({ message: "Sigla eliminada correctamente", deleted });
  } catch (error: any) {
    logger.error(`[TurnSiglaController] Error en deleteTurnSigla: ${error.message}`);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      message: error.message || "Error al eliminar sigla",
    });
  }
};
