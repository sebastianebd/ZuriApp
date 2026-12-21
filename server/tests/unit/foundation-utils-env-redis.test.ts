import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "events";
import path from "path";
import { escapeHtml } from "../../utils/html.util";
import {
  CHILE_TIMEZONE,
  dayjs,
  nowInChile,
  todayUtcDate,
  toCalendarDateUtc,
  getChileMonthYear,
  getChileDayRangeUtc,
  isWithinQuietHoursChile,
} from "../../utils/date.util";
import env from "../../config/env.config";

describe("Fundación Backend (G-00): HTML, Fechas Chile, Env, Logger, Redis y BullMQ", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("html.util — escapeHtml", () => {
    it("escapa caracteres HTML maliciosos (XSS) y maneja null/undefined/números", () => {
      expect(escapeHtml(`<script>alert("x'&")</script>`)).toBe(
        "&lt;script&gt;alert(&quot;x&#39;&amp;&quot;)&lt;/script&gt;",
      );
      expect(escapeHtml(`<img src=x onerror="alert('xss')">&`)).toBe(
        "&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;",
      );
      expect(escapeHtml(null)).toBe("");
      expect(escapeHtml(undefined)).toBe("");
      expect(escapeHtml(0)).toBe("0");
      expect(escapeHtml(12345)).toBe("12345");
      expect(escapeHtml("Texto normal sin símbolos")).toBe(
        "Texto normal sin símbolos",
      );
    });
  });

  describe("date.util — America/Santiago, UTC calendar dates y Quiet Hours", () => {
    it("expone CHILE_TIMEZONE y dayjs extendido con utc y timezone", () => {
      expect(CHILE_TIMEZONE).toBe("America/Santiago");
      expect(typeof dayjs.utc).toBe("function");
      expect(typeof dayjs.tz).toBe("function");
    });

    it("evalúa isWithinQuietHoursChile correctamente en horario de verano (-03) e invierno (-04)", () => {
      // Verano Chile (-03):
      // 2026-01-16T01:30:00Z -> 2026-01-15 22:30 Chile -> true
      expect(isWithinQuietHoursChile("22:00", "07:00", "2026-01-16T01:30:00Z")).toBe(true);
      // 2026-01-16T06:15:00Z -> 2026-01-16 03:15 Chile -> true
      expect(isWithinQuietHoursChile("22:00", "07:00", "2026-01-16T06:15:00Z")).toBe(true);
      // 2026-01-16T10:00:00Z -> 2026-01-16 07:00 Chile -> false (límite exclusivo)
      expect(isWithinQuietHoursChile("22:00", "07:00", "2026-01-16T10:00:00Z")).toBe(false);
      // 2026-01-16T17:00:00Z -> 2026-01-16 14:00 Chile -> false
      expect(isWithinQuietHoursChile("22:00", "07:00", "2026-01-16T17:00:00Z")).toBe(false);

      // Invierno Chile (-04):
      // 2026-05-01T02:30:00Z -> 2026-04-30 22:30 Chile -> true
      expect(isWithinQuietHoursChile("22:00", "07:00", "2026-05-01T02:30:00Z")).toBe(true);
      // 2026-05-01T07:15:00Z -> 2026-05-01 03:15 Chile -> true
      expect(isWithinQuietHoursChile("22:00", "07:00", "2026-05-01T07:15:00Z")).toBe(true);
      // 2026-05-01T11:00:00Z -> 2026-05-01 07:00 Chile -> false
      expect(isWithinQuietHoursChile("22:00", "07:00", "2026-05-01T11:00:00Z")).toBe(false);
      // 2026-05-01T18:00:00Z -> 2026-05-01 14:00 Chile -> false
      expect(isWithinQuietHoursChile("22:00", "07:00", "2026-05-01T18:00:00Z")).toBe(false);

      // Rango sin cruce de medianoche (start < end) y rango vacío (start === end)
      expect(isWithinQuietHoursChile("08:00", "12:00", "2026-05-01T14:00:00Z")).toBe(true); // 10:00 Chile
      expect(isWithinQuietHoursChile("08:00", "12:00", "2026-05-01T16:00:00Z")).toBe(false); // 12:00 Chile
      expect(isWithinQuietHoursChile("22:00", "22:00", "2026-05-01T02:00:00Z")).toBe(false);
    });

    it("calcula getChileMonthYear, todayUtcDate, nowInChile y toCalendarDateUtc cerca de medianoche UTC", () => {
      // 2026-04-01T01:30:00Z es 2026-03-31 22:30 en America/Santiago (-03)
      const nearMidnightSummer = "2026-04-01T01:30:00Z";
      expect(nowInChile(nearMidnightSummer).format("YYYY-MM-DD HH:mm")).toBe("2026-03-31 22:30");
      expect(getChileMonthYear(nearMidnightSummer)).toEqual({ month: 3, year: 2026 });
      expect(todayUtcDate(nearMidnightSummer).toISOString()).toBe("2026-03-31T00:00:00.000Z");

      // 2026-05-01T02:30:00Z es 2026-04-30 22:30 en America/Santiago (-04)
      const nearMidnightWinter = "2026-05-01T02:30:00Z";
      expect(getChileMonthYear(nearMidnightWinter)).toEqual({ month: 4, year: 2026 });
      expect(todayUtcDate(nearMidnightWinter).toISOString()).toBe("2026-04-30T00:00:00.000Z");

      // toCalendarDateUtc normaliza strings y Dates a 00:00:00.000Z
      expect(toCalendarDateUtc("2026-07-15").toISOString()).toBe("2026-07-15T00:00:00.000Z");
      expect(
        toCalendarDateUtc(new Date("2026-07-15T19:45:12.345Z")).toISOString(),
      ).toBe("2026-07-15T00:00:00.000Z");
    });

    it("calcula getChileDayRangeUtc respetando offsets verano (-03) e invierno (-04)", () => {
      const summerRange = getChileDayRangeUtc("2026-01-15");
      expect(summerRange.start.toISOString()).toBe("2026-01-15T03:00:00.000Z");
      expect(summerRange.end.toISOString()).toBe("2026-01-16T02:59:59.999Z");

      const winterRange = getChileDayRangeUtc("2026-05-01");
      expect(winterRange.start.toISOString()).toBe("2026-05-01T04:00:00.000Z");
      expect(winterRange.end.toISOString()).toBe("2026-05-02T03:59:59.999Z");
    });
  });

  describe("env.config — getters centralizados", () => {
    it("expone LOG_LEVEL, API_URL, BACKEND_URL, DISABLE_CONCURRENT_SESSION, PUPPETEER_EXECUTABLE_PATH y WHATSAPP_* con sanitización", () => {
      delete process.env.LOG_LEVEL;
      process.env.NODE_ENV = "development";
      process.env.APP_ENV = "local";
      expect(env.LOG_LEVEL).toBe("debug");

      process.env.NODE_ENV = "production";
      process.env.APP_ENV = "production";
      expect(env.LOG_LEVEL).toBe("info");

      process.env.LOG_LEVEL = "warn";
      expect(env.LOG_LEVEL).toBe("warn");

      // API_URL y BACKEND_URL
      delete process.env.API_URL;
      delete process.env.BACKEND_URL;
      process.env.PORT = "4100";
      expect(env.API_URL).toBe("http://localhost:4100");
      expect(env.BACKEND_URL).toBeUndefined();

      process.env.BACKEND_URL = " https://backend.zuriapp.cl/ ";
      expect(env.BACKEND_URL).toBe("https://backend.zuriapp.cl");
      expect(env.API_URL).toBe("https://backend.zuriapp.cl");

      process.env.API_URL = " https://api.zuriapp.cl/ ";
      expect(env.API_URL).toBe("https://api.zuriapp.cl");

      // DISABLE_CONCURRENT_SESSION
      delete process.env.DISABLE_CONCURRENT_SESSION;
      expect(env.DISABLE_CONCURRENT_SESSION).toBe(false);
      process.env.DISABLE_CONCURRENT_SESSION = "true";
      expect(env.DISABLE_CONCURRENT_SESSION).toBe(true);

      // PUPPETEER_EXECUTABLE_PATH
      delete process.env.PUPPETEER_EXECUTABLE_PATH;
      expect(env.PUPPETEER_EXECUTABLE_PATH).toBeUndefined();
      process.env.PUPPETEER_EXECUTABLE_PATH = " /usr/bin/chromium ";
      expect(env.PUPPETEER_EXECUTABLE_PATH).toBe("/usr/bin/chromium");

      // WHATSAPP_* con limpieza de comillas y espacios
      process.env.WHATSAPP_TOKEN = ` "tok_abc_123" `;
      process.env.WHATSAPP_PHONE_ID = ` '99887766' `;
      process.env.WHATSAPP_VERSION = " v20.0 ";
      process.env.WHATSAPP_OTP_TEMPLATE_NAME = " otp_zuri ";
      process.env.WHATSAPP_TEMPLATE_LANG = " es_CL ";
      expect(env.WHATSAPP_TOKEN).toBe("tok_abc_123");
      expect(env.WHATSAPP_PHONE_ID).toBe("99887766");
      expect(env.WHATSAPP_VERSION).toBe("v20.0");
      expect(env.WHATSAPP_OTP_TEMPLATE_NAME).toBe("otp_zuri");
      expect(env.WHATSAPP_TEMPLATE_LANG).toBe("es_CL");

      // Defaults de WHATSAPP_VERSION y WHATSAPP_TEMPLATE_LANG
      delete process.env.WHATSAPP_VERSION;
      delete process.env.WHATSAPP_TEMPLATE_LANG;
      delete process.env.WHATSAPP_TOKEN;
      delete process.env.WHATSAPP_PHONE_ID;
      delete process.env.WHATSAPP_OTP_TEMPLATE_NAME;
      expect(env.WHATSAPP_VERSION).toBe("v18.0");
      expect(env.WHATSAPP_TEMPLATE_LANG).toBe("es");
      expect(env.WHATSAPP_TOKEN).toBeUndefined();
      expect(env.WHATSAPP_PHONE_ID).toBeUndefined();
      expect(env.WHATSAPP_OTP_TEMPLATE_NAME).toBeUndefined();
    });
  });

  describe("redis.config — delPattern espera todos los pipeline.exec()", () => {
    it("no resuelve hasta que todos los pipeline.exec() finalicen y rechaza si un pipeline falla", async () => {
      const actualRedisModule = await vi.importActual<
        typeof import("../../config/redis.config")
      >("../../config/redis.config");
      const redisClient = actualRedisModule.default as unknown as {
        scanStream: ReturnType<typeof vi.fn>;
        pipeline: ReturnType<typeof vi.fn>;
      };

      // Caso 1: pipeline.exec() asíncrono termina después del evento "end"
      const stream1 = new EventEmitter();
      let resolvePipeline!: (value: unknown) => void;
      const pipelinePromise = new Promise((resolve) => {
        resolvePipeline = resolve;
      });
      const delSpy = vi.fn();

      redisClient.scanStream = vi.fn().mockReturnValue(stream1);
      redisClient.pipeline = vi.fn().mockReturnValue({
        del: delSpy,
        exec: vi.fn().mockReturnValue(pipelinePromise),
      });

      let delPatternResolved = false;
      const op1 = actualRedisModule.delPattern("staff:*").then(() => {
        delPatternResolved = true;
      });

      stream1.emit("data", ["staff:1", "staff:2"]);
      stream1.emit("end");

      // Aún no debe haber resuelto porque pipeline.exec() sigue pendiente
      await Promise.resolve();
      await Promise.resolve();
      expect(delPatternResolved).toBe(false);
      expect(delSpy).toHaveBeenCalledWith("staff:1");
      expect(delSpy).toHaveBeenCalledWith("staff:2");

      resolvePipeline([]);
      await op1;
      expect(delPatternResolved).toBe(true);

      // Caso 2: falla en pipeline.exec() rechaza delPattern
      const stream2 = new EventEmitter();
      redisClient.scanStream = vi.fn().mockReturnValue(stream2);
      redisClient.pipeline = vi.fn().mockReturnValue({
        del: vi.fn(),
        exec: vi.fn().mockRejectedValue(new Error("Redis pipeline failure")),
      });

      const op2 = actualRedisModule.delPattern("dashboard:*");
      stream2.emit("data", ["dashboard:1"]);
      stream2.emit("end");

      await expect(op2).rejects.toThrow("Redis pipeline failure");
    });
  });

  describe("bullmq-connection — puerto por defecto 6379", () => {
    it("asigna port 6379 cuando REDIS_URL omite el puerto explícito y respeta puertos explícitos", async () => {
      process.env.REDIS_URL = "redis://my-redis-host";
      vi.resetModules();
      const withoutPort = await vi.importActual<
        typeof import("../../config/bullmq-connection")
      >("../../config/bullmq-connection");

      expect(withoutPort.default.host).toBe("my-redis-host");
      expect(withoutPort.default.port).toBe(6379);

      process.env.REDIS_URL = "redis://user1:secret@redis.internal:6385";
      vi.resetModules();
      const withPort = await vi.importActual<
        typeof import("../../config/bullmq-connection")
      >("../../config/bullmq-connection");

      expect(withPort.default.host).toBe("redis.internal");
      expect(withPort.default.port).toBe(6385);
      expect(withPort.default.username).toBe("user1");
      expect(withPort.default.password).toBe("secret");
    });
  });

  describe("logger.config — DailyRotateFile compatible con Windows", () => {
    it("usa dirname con path.join(..., 'logs') y filename sin prefijo de carpeta en entorno local", async () => {
      process.env.NODE_ENV = "development";
      process.env.APP_ENV = "local";
      vi.resetModules();

      const actualLoggerModule = await vi.importActual<
        typeof import("../../config/logger.config")
      >("../../config/logger.config");

      const rotateTransport = actualLoggerModule.default.transports.find(
        (t) => "dirname" in t && "filename" in t,
      ) as unknown as { dirname?: string; filename?: string } | undefined;

      expect(rotateTransport).toBeDefined();
      expect(rotateTransport?.dirname).toBe(path.join(process.cwd(), "logs"));
      expect(rotateTransport?.filename).toBe("application-%DATE%.log");
    });
  });
});
