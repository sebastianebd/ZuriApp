import Period from "../models/period.model";
import { Response } from "express";
import { AuthRequest } from "./authentication.middleware";
import { dayjs } from "../utils/date.util";

/**
 * Verifica si una operación de escritura está permitida para el mes/año dado.
 *
 * Reglas:
 * - Si no existe el documento de período → se considera OPEN.
 * - Si el período está OPEN → permitido siempre.
 * - Si el período está CLOSED y `staffId` está en `unlockedUsers` → permitido.
 * - Si el período está CLOSED y `staffId` no tiene excepción → 403 (`PERIOD_LOCKED`).
 *
 * @returns true si se debe continuar, false si ya respondió con 403.
 */
export async function checkPeriodLock(
  _req: AuthRequest,
  res: Response,
  month: number,
  year: number,
  staffId: string,
): Promise<boolean> {
  const period = await Period.findOne({ month, year }).lean();
  if (!period || period.status === "OPEN") return true;

  const isUnlocked =
    Array.isArray(period.unlockedUsers) &&
    Boolean(staffId) &&
    period.unlockedUsers.some((id) => id.toString() === String(staffId));

  if (isUnlocked) return true;

  res.status(403).json({
    message: `El período ${month}/${year} está cerrado. Solicite una excepción al administrador.`,
    code: "PERIOD_LOCKED",
  });
  return false;
}

/**
 * Verifica todos los pares (month, year) cubiertos entre `startDate` y `endDate` (calendario UTC).
 * Retorna false (y responde 403) en el primer período cerrado sin excepción.
 */
export async function checkPeriodLockRange(
  req: AuthRequest,
  res: Response,
  startDate: Date | string,
  endDate: Date | string,
  staffId: string,
): Promise<boolean> {
  const start = dayjs.utc(startDate).startOf("month");
  const end = dayjs.utc(endDate || startDate).startOf("month");

  if (!start.isValid() || !end.isValid()) {
    return true;
  }

  const [from, to] = start.isAfter(end) ? [end, start] : [start, end];

  let cursor = from;
  while (!cursor.isAfter(to, "month")) {
    const allowed = await checkPeriodLock(
      req,
      res,
      cursor.month() + 1,
      cursor.year(),
      staffId,
    );
    if (!allowed) return false;
    cursor = cursor.add(1, "month");
  }

  return true;
}
