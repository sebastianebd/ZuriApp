import rateLimit from "express-rate-limit";
import { Request, Response, NextFunction } from "express";
import env from "./env.config";

// Limitador Global
// Protección básica contra ataques de Denegación de Servicio (DoS) y scraping agresivo.
// Aplica en entornos desplegados (staging y production).
const globalRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  limit: 100, // Límite relajado para uso general
  standardHeaders: true, // Retorna info de límites en headers `RateLimit-*` (Draft-7)
  legacyHeaders: false, // Deshabilita headers `X-RateLimit-*` obsoletos
  message:
    "Demasiadas peticiones desde esta IP, por favor intente nuevamente en 15 minutos.",
});

// Limitador de Autenticación (Login/Register/OTP)
// Política estricta para prevenir ataques de fuerza bruta o Credential Stuffing.
// 5 intentos cada 15 minutos es suficiente para usuarios legítimos pero bloquea bots.
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message:
    "Demasiados intentos de inicio de sesión, por favor intente nuevamente en 15 minutos.",
});

const pushSubscriptionRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message:
      "Demasiadas solicitudes de suscripción push, por favor intente nuevamente en 15 minutos.",
  },
});

const globalLimiter = (req: Request, res: Response, next: NextFunction) =>
  env.isDeployed ? globalRateLimiter(req, res, next) : next();

const authLimiter = (req: Request, res: Response, next: NextFunction) =>
  env.isDeployed ? authRateLimiter(req, res, next) : next();

const pushSubscriptionLimiter = (
  req: Request,
  res: Response,
  next: NextFunction,
) => (env.isDeployed ? pushSubscriptionRateLimiter(req, res, next) : next());

export { globalLimiter, authLimiter, pushSubscriptionLimiter };

// generalLimiter: alias de globalLimiter para rutas públicas y proxies de terceros.
// ponytail: mismo límite que globalLimiter (100 req/15min) — suficiente para ICS y Sentry tunnel.
export const generalLimiter = globalLimiter;

