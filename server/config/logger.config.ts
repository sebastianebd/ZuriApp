import path from "path";
import winston from "winston";
import "winston-daily-rotate-file";
import env from "./env.config";

const { combine, timestamp, printf, colorize, uncolorize, errors, json } =
  winston.format;

// Formato de Log Estructurado para Desarrollo Local
// "YYYY-MM-DD HH:mm:ss [LEVEL]: message"
const logFormat = printf(({ level, message, timestamp, stack }) => {
  return stack
    ? `${timestamp} [${level}]: ${message}\n${stack}`
    : `${timestamp} [${level}]: ${message}`;
});

const level = env.LOG_LEVEL;

const consoleFormat = env.isDeployed
  ? combine(timestamp(), errors({ stack: true }), json())
  : combine(
      colorize(),
      timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
      errors({ stack: true }),
      logFormat,
    );

const transports: winston.transport[] = [
  new winston.transports.Console({ format: consoleFormat }),
];

if (env.isLocal) {
  transports.push(
    new winston.transports.DailyRotateFile({
      dirname: path.join(process.cwd(), "logs"),
      filename: "application-%DATE%.log",
      datePattern: "YYYY-MM-DD",
      zippedArchive: true,
      maxSize: "20m",
      maxFiles: "14d",
      format: combine(
        uncolorize(),
        timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
        errors({ stack: true }),
        logFormat,
      ),
    }) as unknown as winston.transport,
  );
}

const logger = winston.createLogger({
  level,
  transports,
});

export default logger;

