import type { ConnectionOptions } from "bullmq";
import env from "./env.config";

export interface BullmqConnectionConfig {
  host: string;
  port: number;
  password?: string;
  username?: string;
}

// --- Configuración compartida de Redis para BullMQ ---
// Se estandarizan los detalles de conexión para soportar tanto desarrollo local (host)
// como despliegues (parseando la REDIS_URL central).
const bullmqConnection: BullmqConnectionConfig = {
  host: "localhost", // Default Fallback (DX Local)
  port: 6379,
} satisfies ConnectionOptions;

if (env.REDIS_URL) {
  const url = new URL(env.REDIS_URL);
  bullmqConnection.host = url.hostname;
  bullmqConnection.port = Number(url.port) || 6379;
  if (url.password) {
    bullmqConnection.password = url.password;
  }
  if (url.username) {
    bullmqConnection.username = url.username;
  }
}

export default bullmqConnection;
