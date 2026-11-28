import pino, { Logger, LoggerOptions, Level } from "pino";
import { getConfig } from "./config.js";

const REDACT_KEYS = [
  "password",
  "secret",
  "token",
  "key",
  "authorization",
  "cookie",
  "session",
  "credential",
  "apiKey",
  "api_key",
  "accessToken",
  "access_token",
  "refreshToken",
  "refresh_token",
];

function redact(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const lowerKey = key.toLowerCase();
    if (REDACT_KEYS.some((k) => lowerKey.includes(k))) {
      result[key] = "[REDACTED]";
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      result[key] = redact(value as Record<string, unknown>);
    } else {
      result[key] = value;
    }
  }
  return result;
}

export function createLogger(name?: string, options: LoggerOptions = {}): Logger {
  const config = getConfig();
  const level = options.level ?? config.LOG_LEVEL;

  const streams: pino.DestinationStream[] = [];

  if (config.NODE_ENV === "development" || config.NODE_ENV === "test") {
    streams.push({
      stream: pino.transport({
        target: "pino-pretty",
        options: { colorize: true, translateTime: "SYS:standard", ignore: "pid,hostname" },
      }),
    });
  } else {
    streams.push({ stream: process.stdout });
  }

  const baseLogger = pino(
    {
      level,
      base: { service: "cloud-platform", ...(name ? { component: name } : {}) },
      formatters: {
        level: (label) => ({ level: label }),
        bindings: () => ({}),
      },
      redact: { paths: REDACT_KEYS.map((k) => `*.${k}`), censor: "[REDACTED]" },
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    pino.multistream(streams),
  );

  return baseLogger;
}

export function createChildLogger(parent: Logger, bindings: Record<string, unknown>): Logger {
  return parent.child(redact(bindings));
}