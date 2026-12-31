CREATE TABLE IF NOT EXISTS "placement_devices" (
  "id" text PRIMARY KEY NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "accounts"("id"),
  "label" text NOT NULL,
  "token_hash" text NOT NULL,
  "capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "capacity" integer DEFAULT 1 NOT NULL,
  "revoked" boolean DEFAULT false NOT NULL,
  "last_heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "placement_devices_account_idx" ON "placement_devices" ("account_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "task_leases" (
  "task_id" text PRIMARY KEY NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "accounts"("id"),
  "owner" text NOT NULL,
  "epoch" integer DEFAULT 1 NOT NULL,
  "worker_id" text DEFAULT '' NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "task_checkpoints" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "task_id" text NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "accounts"("id"),
  "revision" integer NOT NULL,
  "checksum" text NOT NULL,
  "payload" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_checkpoints_task_idx" ON "task_checkpoints" ("task_id", "revision");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "handoff_transfers" (
  "id" text PRIMARY KEY NOT NULL,
  "task_id" text NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "accounts"("id"),
  "source" text NOT NULL,
  "destination" text NOT NULL,
  "phase" text NOT NULL,
  "safe_to_shutdown" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cloud_jobs" (
  "task_id" text PRIMARY KEY NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "accounts"("id"),
  "prompt" text NOT NULL,
  "state" text DEFAULT 'queued' NOT NULL,
  "progress" integer DEFAULT 0 NOT NULL,
  "result" text,
  "remaining_budget" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
