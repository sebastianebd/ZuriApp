import net from 'node:net'

function getRedisConnectionConfig() {
  const host = process.env.E2E_REDIS_HOST?.trim() || '127.0.0.1'
  const rawPort = process.env.E2E_REDIS_PORT?.trim()
  const port = rawPort ? Number(rawPort) : 6379

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid E2E_REDIS_PORT value: "${rawPort}". Expected integer 1..65535.`)
  }

  return { host, port }
}

function encodeRespCommand(args: string[]): Buffer {
  const parts: Buffer[] = [Buffer.from(`*${args.length}\r\n`, 'utf-8')]
  for (const arg of args) {
    const byteLen = Buffer.byteLength(arg, 'utf-8')
    parts.push(Buffer.from(`$${byteLen}\r\n${arg}\r\n`, 'utf-8'))
  }
  return Buffer.concat(parts)
}

function tryParseRespReply(buffer: Buffer): { done: boolean; value: string | number | null } {
  if (buffer.length === 0) return { done: false, value: null }

  const prefix = String.fromCharCode(buffer[0])
  const lineEnd = buffer.indexOf('\r\n')
  if (lineEnd === -1) return { done: false, value: null }

  const header = buffer.subarray(1, lineEnd).toString('utf-8')

  if (prefix === '+') {
    return { done: true, value: header }
  }
  if (prefix === '-') {
    throw new Error(`Redis error reply: ${header}`)
  }
  if (prefix === ':') {
    return { done: true, value: Number(header) }
  }
  if (prefix === '$') {
    const length = Number(header)
    if (length === -1) {
      return { done: true, value: null }
    }
    const payloadStart = lineEnd + 2
    const payloadEnd = payloadStart + length
    if (buffer.length < payloadEnd + 2) {
      return { done: false, value: null }
    }
    return {
      done: true,
      value: buffer.subarray(payloadStart, payloadEnd).toString('utf-8')
    }
  }

  throw new Error(`Unsupported Redis RESP reply prefix: "${prefix}"`)
}

async function sendRedisCommand(args: string[]): Promise<string | number | null> {
  const { host, port } = getRedisConnectionConfig()

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port })
    let settled = false
    let buffer: Buffer = Buffer.alloc(0)

    const finish = (err?: Error, value?: string | number | null) => {
      if (settled) return
      settled = true
      socket.removeAllListeners()
      socket.end()
      socket.destroy()
      if (err) {
        reject(err)
      } else {
        resolve(value ?? null)
      }
    }

    socket.setTimeout(5000, () => {
      finish(new Error(`Redis command timed out (${host}:${port}): ${args[0]}`))
    })

    socket.on('error', (err) => {
      finish(new Error(`Redis connection error (${host}:${port}): ${err.message}`))
    })

    socket.on('connect', () => {
      socket.write(encodeRespCommand(args))
    })

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      try {
        const parsed = tryParseRespReply(buffer)
        if (parsed.done) {
          finish(undefined, parsed.value)
        }
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)))
      }
    })
  })
}

export function normalizeCleanRut(rut: string): string {
  const cleaned = rut.replace(/[.\s]/g, '').toUpperCase()
  if (!cleaned.includes('-') && cleaned.length >= 8) {
    return `${cleaned.slice(0, -1)}-${cleaned.slice(-1)}`
  }
  return cleaned
}

/**
 * Reads the real OTP stored by server/config/redis.config.ts under `pwa:otp:<cleanRut>`
 * and parses its JSON-stringified value.
 */
export async function getPwaOtp(cleanRut: string): Promise<string> {
  const normalized = normalizeCleanRut(cleanRut)
  const key = `pwa:otp:${normalized}`
  const raw = await sendRedisCommand(['GET', key])

  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error(`No OTP found in Redis under key "${key}".`)
  }

  let parsed: unknown = raw
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = raw
  }

  const otp = String(parsed).trim()
  if (!/^\d{6}$/.test(otp)) {
    throw new Error(`Unexpected OTP format in Redis under key "${key}": "${raw}"`)
  }

  return otp
}

/**
 * Clears PWA OTP request/verify rate limit counters so multi-browser runs do not hit 429.
 */
export async function clearPwaRateLimit(cleanRut: string): Promise<void> {
  const normalized = normalizeCleanRut(cleanRut)
  await sendRedisCommand([
    'DEL',
    `pwa:otp:ratelimit:${normalized}`,
    `pwa:verify_attempts:${normalized}`
  ])
}
