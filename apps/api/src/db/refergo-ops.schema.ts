import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const refergoOpsSchema = pgSchema("refergo_ops");

export const demoSessions = refergoOpsSchema.table(
  "demo_sessions",
  {
    id: uuid("id").primaryKey(),
    ipHash: varchar("ip_hash", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("idx_demo_sessions_expires_at").on(table.expiresAt)],
);

export const ipSessionLimits = refergoOpsSchema.table(
  "ip_session_limits",
  {
    ipHash: varchar("ip_hash", { length: 64 }).notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    sessionCount: integer("session_count").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.ipHash, table.windowStart] }),
    index("idx_ip_session_limits_expires_at").on(table.expiresAt),
  ],
);

export const sessionTakeoverOverrides = refergoOpsSchema.table(
  "session_takeover_overrides",
  {
    demoSessionId: uuid("demo_session_id")
      .notNull()
      .references(() => demoSessions.id, { onDelete: "cascade" }),
    phoneNumber: varchar("phone_number", { length: 64 }).notNull(),
    overrideKind: varchar("override_kind", { length: 16 }).notNull(),
    humanTakeoverUntil: timestamp("human_takeover_until", { withTimezone: true }),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.demoSessionId, table.phoneNumber] }),
    check(
      "chk_takeover_override_kind",
      sql`${table.overrideKind} IN ('EXTEND', 'RELEASE')`,
    ),
    check(
      "chk_takeover_override_paired",
      sql`(${table.overrideKind} = 'EXTEND' AND ${table.humanTakeoverUntil} IS NOT NULL AND ${table.releasedAt} IS NULL) OR (${table.overrideKind} = 'RELEASE' AND ${table.humanTakeoverUntil} IS NULL AND ${table.releasedAt} IS NOT NULL)`,
    ),
  ],
);

export const escalationTriageOverrides = refergoOpsSchema.table(
  "escalation_triage_overrides",
  {
    demoSessionId: uuid("demo_session_id")
      .notNull()
      .references(() => demoSessions.id, { onDelete: "cascade" }),
    escalationId: bigint("escalation_id", { mode: "number" }).notNull(),
    status: varchar("status", { length: 20 }).notNull(),
    resolutionNote: text("resolution_note"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.demoSessionId, table.escalationId] }),
    check(
      "chk_escalation_triage_status",
      sql`${table.status} IN ('OPEN', 'HANDLED', 'DISMISSED')`,
    ),
  ],
);

export const deliveryResolutionOverrides = refergoOpsSchema.table(
  "delivery_resolution_overrides",
  {
    demoSessionId: uuid("demo_session_id")
      .notNull()
      .references(() => demoSessions.id, { onDelete: "cascade" }),
    failedDeliveryId: bigint("failed_delivery_id", { mode: "number" }).notNull(),
    resolved: boolean("resolved").notNull(),
    resolutionNote: text("resolution_note"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.demoSessionId, table.failedDeliveryId] })],
);

export const paymentReviews = refergoOpsSchema.table(
  "payment_reviews",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    demoSessionId: uuid("demo_session_id")
      .notNull()
      .references(() => demoSessions.id, { onDelete: "cascade" }),
    orderId: bigint("order_id", { mode: "number" }).notNull(),
    provider: varchar("provider", { length: 16 }).notNull(),
    amountPen: numeric("amount_pen", { precision: 10, scale: 2 }).notNull(),
    operationCode: varchar("operation_code", { length: 32 }).notNull(),
    fixtureSvgKey: varchar("fixture_svg_key", { length: 64 }).notNull(),
    status: varchar("status", { length: 20 }).notNull(),
    rejectionReason: text("rejection_reason"),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_payment_reviews_session_order_provider_op").on(
      table.demoSessionId,
      table.orderId,
      table.provider,
      table.operationCode,
    ),
    check("chk_payment_reviews_provider", sql`${table.provider} IN ('yape', 'plin')`),
    check("chk_payment_reviews_amount_pos", sql`${table.amountPen} > 0`),
    check(
      "chk_payment_reviews_status",
      sql`${table.status} IN ('PENDING_REVIEW', 'VERIFIED', 'REJECTED_FRAUD')`,
    ),
    check(
      "chk_payment_reviews_rejection_reason",
      sql`${table.status} <> 'REJECTED_FRAUD' OR length(btrim(COALESCE(${table.rejectionReason}, ''))) BETWEEN 1 AND 500`,
    ),
  ],
);

export const auditLog = refergoOpsSchema.table(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    demoSessionId: uuid("demo_session_id")
      .notNull()
      .references(() => demoSessions.id, { onDelete: "cascade" }),
    requestId: varchar("request_id", { length: 64 }).notNull(),
    action: varchar("action", { length: 64 }).notNull(),
    entityType: varchar("entity_type", { length: 40 }).notNull(),
    entityId: varchar("entity_id", { length: 64 }).notNull(),
    beforeState: jsonb("before_state"),
    afterState: jsonb("after_state"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_audit_log_session_id_desc").on(table.demoSessionId, table.id.desc()),
  ],
);
