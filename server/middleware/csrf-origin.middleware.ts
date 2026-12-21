import { Request, Response, NextFunction } from "express";
import env from "../config/env.config";
import { getAllowedOrigins } from "../config/allowedOrigins.config";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Mitigación CSRF para rutas mutadoras autenticadas por cookie cuando SameSite=None (staging y production).
 * Valida que el encabezado Origin o Referer coincida con un origen confiable en allowedOrigins.
 */
export const verifyCsrfOrigin = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (!env.isDeployed || !MUTATING_METHODS.has(req.method.toUpperCase())) {
    return next();
  }

  let candidateOrigin = req.headers.origin?.trim().replace(/\/$/, "");

  if (!candidateOrigin && req.headers.referer) {
    try {
      candidateOrigin = new URL(req.headers.referer).origin.replace(/\/$/, "");
    } catch {
      candidateOrigin = undefined;
    }
  }

  const allowed = getAllowedOrigins();
  if (!candidateOrigin || !allowed.includes(candidateOrigin)) {
    return res.status(403).json({
      success: false,
      message: "Origen no permitido (protección CSRF)",
    });
  }

  return next();
};

export default verifyCsrfOrigin;
