import { z } from "zod";

const HEX_64_REGEX = /^[0-9a-f]{64}$/i;

const DEV_PLACEHOLDER_SECRETS = new Set([
  "0000000000000000000000000000000000000000000000000000000000000001",
  "0000000000000000000000000000000000000000000000000000000000000002",
  "0000000000000000000000000000000000000000000000000000000000000003",
]);

function parseBooleanFlag(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value === "") {
    return defaultValue;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  throw new Error(`Invalid boolean env value: "${value}"`);
}

function emptyToUndefined(value: string | undefined): string | undefined {
  if (value === undefined || value.trim() === "") {
    return undefined;
  }
  return value.trim();
}

function isValidCidr(entry: string): boolean {
  const parts = entry.split("/");
  if (parts.length !== 2) {
    return false;
  }
  const ip = parts[0] ?? "";
  const prefixRaw = parts[1] ?? "";
  if (!/^\d+$/.test(prefixRaw)) {
    return false;
  }
  const prefix = Number(prefixRaw);
  const ipv4Parts = ip.split(".");
  if (ipv4Parts.length === 4) {
    const validOctets = ipv4Parts.every((octet) => {
      if (!/^\d{1,3}$/.test(octet)) return false;
      const n = Number(octet);
      return n >= 0 && n <= 255;
    });
    return validOctets && prefix >= 0 && prefix <= 32;
  }
  if (ip.includes(":") && /^[0-9a-fA-F:]+$/.test(ip)) {
    return prefix >= 0 && prefix <= 128;
  }
  return false;
}

const hex64Schema = z
  .string()
  .trim()
  .regex(HEX_64_REGEX, "Must be a 64-character hex string (32 bytes)")
  .refine((v) => Buffer.from(v, "hex").length === 32, {
    message: "Must decode to exactly 32 bytes",
  });

const optionalHex64Schema = z.preprocess(
  (v) => (typeof v === "string" ? emptyToUndefined(v) : v),
  hex64Schema.optional(),
);

const booleanEnvSchema = (defaultValue: boolean) =>
  z.preprocess(
    (v) => {
      if (typeof v === "boolean") return v;
      if (typeof v === "string" || v === undefined) {
        return parseBooleanFlag(v, defaultValue);
      }
      return v;
    },
    z.boolean(),
  );

const positiveIntSchema = (defaultValue: number, max?: number) => {
  const base = z.coerce.number().int().positive();
  return z.preprocess(
    (v) => (v === undefined || v === "" ? defaultValue : v),
    max !== undefined ? base.max(max) : base,
  );
};

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: positiveIntSchema(3000, 65535),
    HOST: z.string().trim().min(1).default("0.0.0.0"),
    DATABASE_URL: z.string().trim().min(1),
    DATABASE_MIGRATION_URL: z.preprocess(
      (v) => (typeof v === "string" ? emptyToUndefined(v) : v),
      z.string().trim().min(1).optional(),
    ),
    DEMO_COOKIE_SECRET: hex64Schema,
    DEMO_COOKIE_SECRET_PREVIOUS: optionalHex64Schema,
    IP_HASH_SECRET: hex64Schema,
    SESSION_KEY_SECRET: hex64Schema,
    SESSION_KEY_SECRET_PREVIOUS: optionalHex64Schema,
    CORS_ORIGIN: z.string().trim().min(1).default("http://localhost:5173"),
    TRUST_CLOUDFLARE_HEADERS: booleanEnvSchema(false),
    TRUSTED_PROXY_CIDRS: z
      .string()
      .default("127.0.0.1/32")
      .transform((raw, ctx) => {
        const list = raw
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        if (list.length === 0) {
          ctx.addIssue({
            code: "custom",
            message: "TRUSTED_PROXY_CIDRS must contain at least one valid CIDR",
          });
          return z.NEVER;
        }
        for (const cidr of list) {
          if (!isValidCidr(cidr)) {
            ctx.addIssue({
              code: "custom",
              message: `Invalid CIDR in TRUSTED_PROXY_CIDRS: "${cidr}"`,
            });
            return z.NEVER;
          }
        }
        return list;
      }),
    ENABLE_PAYMENT_REVIEWS: booleanEnvSchema(false),
    MAX_DELTAS_PER_SESSION: positiveIntSchema(200),
    MAX_AUDIT_LOG_PER_SESSION: positiveIntSchema(500),
    GLOBAL_MAX_ACTIVE_SESSIONS: positiveIntSchema(2000),
    RATE_LIMIT_MUTATIONS_PER_MIN: positiveIntSchema(60),
    SESSION_TTL_MINUTES: positiveIntSchema(45),
    IP_SESSIONS_PER_HOUR: positiveIntSchema(20),
    COOKIE_MODE: z.enum(["host_secure", "local_dev"]).default("local_dev"),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.NODE_ENV !== "production") {
      return;
    }
    if (cfg.COOKIE_MODE === "local_dev") {
      ctx.addIssue({
        code: "custom",
        path: ["COOKIE_MODE"],
        message: "COOKIE_MODE must be 'host_secure' in production",
      });
    }
    const secretChecks: Array<[keyof typeof cfg, string | undefined]> = [
      ["DEMO_COOKIE_SECRET", cfg.DEMO_COOKIE_SECRET],
      ["DEMO_COOKIE_SECRET_PREVIOUS", cfg.DEMO_COOKIE_SECRET_PREVIOUS],
      ["IP_HASH_SECRET", cfg.IP_HASH_SECRET],
      ["SESSION_KEY_SECRET", cfg.SESSION_KEY_SECRET],
      ["SESSION_KEY_SECRET_PREVIOUS", cfg.SESSION_KEY_SECRET_PREVIOUS],
    ];
    for (const [key, val] of secretChecks) {
      if (val && DEV_PLACEHOLDER_SECRETS.has(val.toLowerCase())) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} must not use a development placeholder secret in production`,
        });
      }
    }
    if (cfg.CORS_ORIGIN.includes("*") || cfg.CORS_ORIGIN.includes(",")) {
      ctx.addIssue({
        code: "custom",
        path: ["CORS_ORIGIN"],
        message: "CORS_ORIGIN must be a single exact https:// origin in production",
      });
    } else {
      try {
        const parsed = new URL(cfg.CORS_ORIGIN);
        if (parsed.protocol !== "https:" || parsed.origin !== cfg.CORS_ORIGIN) {
          ctx.addIssue({
            code: "custom",
            path: ["CORS_ORIGIN"],
            message: "CORS_ORIGIN must be a single exact https:// origin in production",
          });
        }
      } catch {
        ctx.addIssue({
          code: "custom",
          path: ["CORS_ORIGIN"],
          message: "CORS_ORIGIN must be a valid https:// URL in production",
        });
      }
    }
  });

export type AppEnv = z.output<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv | Record<string, string | undefined>): AppEnv {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return result.data;
}

export function createOpenApiStubEnv(): AppEnv {
  return parseEnv({
    NODE_ENV: "development",
    PORT: "3000",
    HOST: "127.0.0.1",
    DATABASE_URL: "postgres://unused:unused@127.0.0.1:5432/unused",
    DEMO_COOKIE_SECRET: "0000000000000000000000000000000000000000000000000000000000000001",
    IP_HASH_SECRET: "0000000000000000000000000000000000000000000000000000000000000002",
    SESSION_KEY_SECRET: "0000000000000000000000000000000000000000000000000000000000000003",
    CORS_ORIGIN: "http://localhost:5173",
    COOKIE_MODE: "local_dev",
    TRUST_CLOUDFLARE_HEADERS: "false",
    TRUSTED_PROXY_CIDRS: "127.0.0.1/32",
    ENABLE_PAYMENT_REVIEWS: "false",
  });
}
