import {
  bigint,
  boolean,
  char,
  date,
  doublePrecision,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  serial,
  text,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";

export const refergoBotSchema = pgSchema("refergo_bot");

export const agencies = refergoBotSchema.table("agencies", {
  id: serial("id").primaryKey(),
  brand: varchar("brand", { length: 20 }).notNull(),
  externalCode: varchar("external_code", { length: 64 }),
  name: varchar("name", { length: 200 }).notNull(),
  department: varchar("department", { length: 80 }).notNull(),
  province: varchar("province", { length: 80 }).notNull(),
  district: varchar("district", { length: 80 }).notNull(),
  address: text("address").notNull(),
  reference: text("reference").notNull(),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  active: boolean("active").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  source: varchar("source", { length: 30 }).notNull(),
  sourceHash: varchar("source_hash", { length: 64 }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  needsReview: boolean("needs_review").notNull(),
  referenceCurated: boolean("reference_curated").notNull(),
  metadata: jsonb("metadata").notNull(),
  missingStreak: integer("missing_streak").notNull(),
});

export const agencySyncRuns = refergoBotSchema.table("agency_sync_runs", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  brand: varchar("brand", { length: 20 }).notNull(),
  provider: varchar("provider", { length: 50 }).notNull(),
  status: varchar("status", { length: 30 }).notNull(),
  dryRun: boolean("dry_run").notNull(),
  fetchedCount: integer("fetched_count").notNull(),
  insertedCount: integer("inserted_count").notNull(),
  updatedCount: integer("updated_count").notNull(),
  deactivatedCount: integer("deactivated_count").notNull(),
  diffSummary: jsonb("diff_summary").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  errorMessage: text("error_message"),
});

export const orders = refergoBotSchema.table("orders", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  customerPhone: varchar("customer_phone", { length: 64 }).notNull(),
  dni: char("dni", { length: 8 }).notNull(),
  fullName: varchar("full_name", { length: 200 }).notNull(),
  recipientPhone: varchar("recipient_phone", { length: 15 }).notNull(),
  agencyId: integer("agency_id").notNull(),
  status: varchar("status", { length: 30 }).notNull().default("CONFIRMED"),
  rawPayload: jsonb("raw_payload").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  isDemo: boolean("is_demo").notNull(),
});

export const botSessions = refergoBotSchema.table("bot_sessions", {
  phoneNumber: varchar("phone_number", { length: 64 }).primaryKey(),
  conversationId: varchar("conversation_id", { length: 128 }),
  currentStep: varchar("current_step", { length: 40 }).notNull(),
  contextData: jsonb("context_data").notNull(),
  humanTakeoverUntil: timestamp("human_takeover_until", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

export const aiEscalations = refergoBotSchema.table("ai_escalations", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  phoneNumber: varchar("phone_number", { length: 64 }).notNull(),
  conversationId: varchar("conversation_id", { length: 128 }),
  senderName: varchar("sender_name", { length: 150 }).notNull(),
  category: varchar("category", { length: 40 }).notNull(),
  reason: text("reason").notNull(),
  customerMessage: text("customer_message").notNull(),
  botBridgeReply: text("bot_bridge_reply").notNull(),
  leadProfile: jsonb("lead_profile").notNull(),
  telegramNotified: boolean("telegram_notified").notNull(),
  telegramMessageId: bigint("telegram_message_id", { mode: "number" }),
  fallbackEmailSent: boolean("fallback_email_sent").notNull(),
  status: varchar("status", { length: 20 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const failedDeliveries = refergoBotSchema.table("failed_deliveries", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  workflowId: varchar("workflow_id", { length: 64 }).notNull(),
  phoneNumber: varchar("phone_number", { length: 64 }).notNull(),
  conversationId: varchar("conversation_id", { length: 128 }),
  errorCode: varchar("error_code", { length: 64 }).notNull(),
  errorSummary: text("error_summary").notNull(),
  payloadMeta: jsonb("payload_meta").notNull(),
  resolved: boolean("resolved").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const rateLimits = refergoBotSchema.table(
  "rate_limits",
  {
    phoneNumber: varchar("phone_number", { length: 64 }).notNull(),
    metric: varchar("metric", { length: 32 }).notNull(),
    bucketDate: date("bucket_date").notNull(),
    count: integer("count").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.phoneNumber, table.metric, table.bucketDate] })],
);
