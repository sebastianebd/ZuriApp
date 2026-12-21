import Redis from "ioredis";
import env from "./env.config";
import logger from "./logger.config";

// Cliente Redis Singleton
// Utilizamos 'ioredis' por su soporte robusto para Promesas y Cluster.
const redisUrl = env.REDIS_URL;

const redis = new Redis(redisUrl);

redis.on("connect", () => {
  logger.info("✅ Conectado a Redis");
});

redis.on("error", (err: unknown) => {
  logger.error("❌ Error en conexión a Redis:", err);
});

// A continuación, exportamos wrappers tipados para operaciones comunes.
// Esto nos permite cambiar la implementación subyacente o añadir logging/métricas
// centralizado sin afectar al resto de la aplicación.

// Lectura Tipada (JSON)
export const get = async (key: string) => {
  const value = await redis.get(key);
  return value ? JSON.parse(value) : null;
};

// Escritura con TTL
// TTL (Time To Live) por defecto de 300s (5 min) para evitar datos obsoletos (Stale Data).
export const set = async (
  key: string,
  value: unknown,
  ttlSeconds: number = 300,
) => {
  await redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
};

// Eliminación Directa
export const del = async (key: string) => {
  await redis.del(key);
};

// Incremento atómico con TTL fijo en la primera escritura
export const incrWithTtl = async (
  key: string,
  ttlSeconds: number,
): Promise<number> => {
  const lua = `
    local current = redis.call("INCR", KEYS[1])
    if current == 1 then
      redis.call("EXPIRE", KEYS[1], tonumber(ARGV[1]))
    end
    return current
  `;
  const result = await redis.eval(lua, 1, key, ttlSeconds);
  return Number(result);
};

// Consumo atómico de OTP (compara y elimina en una sola operación Lua, evitando TOCTOU)
export const consumeOtpIfMatch = async (
  key: string,
  expectedOtp: string,
): Promise<boolean> => {
  const lua = `
    local current = redis.call("GET", KEYS[1])
    if current == ARGV[1] or current == ARGV[2] then
      redis.call("DEL", KEYS[1])
      return 1
    end
    return 0
  `;
  const result = await redis.eval(
    lua,
    1,
    key,
    expectedOtp,
    JSON.stringify(expectedOtp),
  );
  return Number(result) === 1;
};

// Invalidación por Patrón (Wildcard)
// Utiliza SCAN en lugar de KEYS para evitar bloquear el hilo principal de Redis
// en bases de datos con gran volumen de claves.
// Útil para invalidar grupos de caché (ej: "users:*") tras una actualización.
export const delPattern = (pattern: string): Promise<void> => {
  return new Promise<void>((resolve, reject) => {
    const stream = redis.scanStream({
      match: pattern,
    });

    const pendingExecutions: Promise<unknown>[] = [];
    let settled = false;

    const fail = (err: unknown) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    };

    stream.on("data", (keys: string[]) => {
      if (keys.length) {
        const pipeline = redis.pipeline();
        keys.forEach((key: string) => {
          pipeline.del(key);
        });
        const execPromise = Promise.resolve(pipeline.exec()).catch((err: unknown) => {
          fail(err);
        });
        pendingExecutions.push(execPromise);
      }
    });

    stream.on("end", () => {
      Promise.all(pendingExecutions)
        .then(() => {
          if (!settled) {
            settled = true;
            resolve();
          }
        })
        .catch(fail);
    });

    stream.on("error", (err: unknown) => {
      fail(err);
    });
  });
};

export default redis;
