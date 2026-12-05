import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

export const CHILE_TIMEZONE = "America/Santiago";
export { dayjs };

/**
 * Retorna la fecha/hora actual (o de referencia) convertida a la zona horaria America/Santiago.
 */
export function nowInChile(referenceDate?: Date | string): dayjs.Dayjs {
  return referenceDate !== undefined
    ? dayjs(referenceDate).tz(CHILE_TIMEZONE)
    : dayjs().tz(CHILE_TIMEZONE);
}

/**
 * Normaliza una fecha calendario (YYYY-MM-DD o Date) a medianoche UTC (00:00:00.000Z)
 * para comparaciones consistentes sin desplazamiento de zona horaria del host.
 */
export function toCalendarDateUtc(date: Date | string): Date {
  return dayjs.utc(date).startOf("day").toDate();
}

/**
 * Toma la fecha calendario vigente en America/Santiago (YYYY-MM-DD)
 * y retorna su Date correspondiente a las 00:00:00.000Z.
 */
export function todayUtcDate(referenceDate?: Date | string): Date {
  const chileDateStr = nowInChile(referenceDate).format("YYYY-MM-DD");
  return toCalendarDateUtc(chileDateStr);
}

/**
 * Retorna el mes (1..12) y año calendario vigentes en America/Santiago.
 */
export function getChileMonthYear(date?: Date | string): {
  month: number;
  year: number;
} {
  const d = nowInChile(date);
  return {
    month: d.month() + 1,
    year: d.year(),
  };
}

/**
 * Para una fecha calendario YYYY-MM-DD en America/Santiago, retorna el rango
 * { start, end } como instancias Date UTC equivalentes a 00:00:00.000 y 23:59:59.999 hora Chile.
 */
export function getChileDayRangeUtc(dateStr: string): {
  start: Date;
  end: Date;
} {
  const start = dayjs.tz(`${dateStr} 00:00:00`, CHILE_TIMEZONE).startOf("day");
  const end = dayjs.tz(`${dateStr} 23:59:59.999`, CHILE_TIMEZONE).endOf("day");
  return {
    start: start.toDate(),
    end: end.toDate(),
  };
}

function parseTimeToMinutes(timeStr: string): number {
  const parts = timeStr.split(":");
  if (parts.length !== 2) {
    return Number.NaN;
  }
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return Number.NaN;
  }
  return hours * 60 + minutes;
}

/**
 * Evalúa si el instante `now` (o actual) cae dentro del horario de silencio (Quiet Hours)
 * en America/Santiago. Soporta rangos que cruzan medianoche (ej. 22:00-07:00).
 */
export function isWithinQuietHoursChile(
  start: string = "22:00",
  end: string = "07:00",
  now?: Date | string,
): boolean {
  const startMinutes = parseTimeToMinutes(start);
  const endMinutes = parseTimeToMinutes(end);

  if (Number.isNaN(startMinutes) || Number.isNaN(endMinutes)) {
    return false;
  }
  if (startMinutes === endMinutes) {
    return false;
  }

  const chileNow = nowInChile(now);
  const currentMinutes = chileNow.hour() * 60 + chileNow.minute();

  if (startMinutes > endMinutes) {
    return currentMinutes >= startMinutes || currentMinutes < endMinutes;
  }
  return currentMinutes >= startMinutes && currentMinutes < endMinutes;
}
