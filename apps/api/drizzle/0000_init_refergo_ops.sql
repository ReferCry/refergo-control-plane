CREATE SCHEMA IF NOT EXISTS "refergo_ops";
--> statement-breakpoint
CREATE TABLE "refergo_ops"."audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"demo_session_id" uuid NOT NULL,
	"request_id" varchar(64) NOT NULL,
	"action" varchar(64) NOT NULL,
	"entity_type" varchar(40) NOT NULL,
	"entity_id" varchar(64) NOT NULL,
	"before_state" jsonb,
	"after_state" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "refergo_ops"."delivery_resolution_overrides" (
	"demo_session_id" uuid NOT NULL,
	"failed_delivery_id" bigint NOT NULL,
	"resolved" boolean NOT NULL,
	"resolution_note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_resolution_overrides_demo_session_id_failed_delivery_id_pk" PRIMARY KEY("demo_session_id","failed_delivery_id")
);
--> statement-breakpoint
CREATE TABLE "refergo_ops"."demo_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ip_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "refergo_ops"."escalation_triage_overrides" (
	"demo_session_id" uuid NOT NULL,
	"escalation_id" bigint NOT NULL,
	"status" varchar(20) NOT NULL,
	"resolution_note" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "escalation_triage_overrides_demo_session_id_escalation_id_pk" PRIMARY KEY("demo_session_id","escalation_id"),
	CONSTRAINT "chk_escalation_triage_status" CHECK ("refergo_ops"."escalation_triage_overrides"."status" IN ('OPEN', 'HANDLED', 'DISMISSED'))
);
--> statement-breakpoint
CREATE TABLE "refergo_ops"."ip_session_limits" (
	"ip_hash" varchar(64) NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"session_count" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ip_session_limits_ip_hash_window_start_pk" PRIMARY KEY("ip_hash","window_start")
);
--> statement-breakpoint
CREATE TABLE "refergo_ops"."payment_reviews" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"demo_session_id" uuid NOT NULL,
	"order_id" bigint NOT NULL,
	"provider" varchar(16) NOT NULL,
	"amount_pen" numeric(10, 2) NOT NULL,
	"operation_code" varchar(32) NOT NULL,
	"fixture_svg_key" varchar(64) NOT NULL,
	"status" varchar(20) NOT NULL,
	"rejection_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_payment_reviews_session_order_provider_op" UNIQUE("demo_session_id","order_id","provider","operation_code"),
	CONSTRAINT "chk_payment_reviews_provider" CHECK ("refergo_ops"."payment_reviews"."provider" IN ('yape', 'plin')),
	CONSTRAINT "chk_payment_reviews_amount_pos" CHECK ("refergo_ops"."payment_reviews"."amount_pen" > 0),
	CONSTRAINT "chk_payment_reviews_status" CHECK ("refergo_ops"."payment_reviews"."status" IN ('PENDING_REVIEW', 'VERIFIED', 'REJECTED_FRAUD')),
	CONSTRAINT "chk_payment_reviews_rejection_reason" CHECK ("refergo_ops"."payment_reviews"."status" <> 'REJECTED_FRAUD' OR length(btrim(COALESCE("refergo_ops"."payment_reviews"."rejection_reason", ''))) BETWEEN 1 AND 500)
);
--> statement-breakpoint
CREATE TABLE "refergo_ops"."session_takeover_overrides" (
	"demo_session_id" uuid NOT NULL,
	"phone_number" varchar(64) NOT NULL,
	"override_kind" varchar(16) NOT NULL,
	"human_takeover_until" timestamp with time zone,
	"released_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_takeover_overrides_demo_session_id_phone_number_pk" PRIMARY KEY("demo_session_id","phone_number"),
	CONSTRAINT "chk_takeover_override_kind" CHECK ("refergo_ops"."session_takeover_overrides"."override_kind" IN ('EXTEND', 'RELEASE')),
	CONSTRAINT "chk_takeover_override_paired" CHECK (("refergo_ops"."session_takeover_overrides"."override_kind" = 'EXTEND' AND "refergo_ops"."session_takeover_overrides"."human_takeover_until" IS NOT NULL AND "refergo_ops"."session_takeover_overrides"."released_at" IS NULL) OR ("refergo_ops"."session_takeover_overrides"."override_kind" = 'RELEASE' AND "refergo_ops"."session_takeover_overrides"."human_takeover_until" IS NULL AND "refergo_ops"."session_takeover_overrides"."released_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "refergo_ops"."audit_log" ADD CONSTRAINT "audit_log_demo_session_id_demo_sessions_id_fk" FOREIGN KEY ("demo_session_id") REFERENCES "refergo_ops"."demo_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refergo_ops"."delivery_resolution_overrides" ADD CONSTRAINT "delivery_resolution_overrides_demo_session_id_demo_sessions_id_fk" FOREIGN KEY ("demo_session_id") REFERENCES "refergo_ops"."demo_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refergo_ops"."escalation_triage_overrides" ADD CONSTRAINT "escalation_triage_overrides_demo_session_id_demo_sessions_id_fk" FOREIGN KEY ("demo_session_id") REFERENCES "refergo_ops"."demo_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refergo_ops"."payment_reviews" ADD CONSTRAINT "payment_reviews_demo_session_id_demo_sessions_id_fk" FOREIGN KEY ("demo_session_id") REFERENCES "refergo_ops"."demo_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refergo_ops"."session_takeover_overrides" ADD CONSTRAINT "session_takeover_overrides_demo_session_id_demo_sessions_id_fk" FOREIGN KEY ("demo_session_id") REFERENCES "refergo_ops"."demo_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_audit_log_session_id_desc" ON "refergo_ops"."audit_log" USING btree ("demo_session_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_demo_sessions_expires_at" ON "refergo_ops"."demo_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_ip_session_limits_expires_at" ON "refergo_ops"."ip_session_limits" USING btree ("expires_at");