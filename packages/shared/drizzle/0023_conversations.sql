CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bot_id" uuid NOT NULL,
	"title" text DEFAULT 'New chat' NOT NULL,
	"title_source" text DEFAULT 'auto' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_bot_id_bots_id_fk" FOREIGN KEY ("bot_id") REFERENCES "public"."bots"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "conversations_bot_id_idx" ON "conversations" USING btree ("bot_id");
--> statement-breakpoint
ALTER TABLE "turns" ADD COLUMN "conversation_id" uuid;
--> statement-breakpoint
ALTER TABLE "turns" ADD CONSTRAINT "turns_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "turns_conversation_id_idx" ON "turns" USING btree ("conversation_id");
--> statement-breakpoint
-- Backfill: one conversation per bot that already has turns (or any bot), title from first user prompt.
INSERT INTO "conversations" ("id", "bot_id", "title", "title_source", "created_at", "updated_at")
SELECT
  gen_random_uuid(),
  b."id",
  COALESCE(
    NULLIF(
      LEFT(
        (
          SELECT t."input"->>'prompt'
          FROM "turns" t
          WHERE t."bot_id" = b."id" AND t."type" = 'user' AND COALESCE(t."input"->>'prompt', '') <> ''
          ORDER BY t."created_at" ASC
          LIMIT 1
        ),
        40
      ),
      ''
    ),
    'New chat'
  ),
  'auto',
  COALESCE(
    (SELECT MIN(t."created_at") FROM "turns" t WHERE t."bot_id" = b."id"),
    b."created_at"
  ),
  COALESCE(
    (SELECT MAX(t."created_at") FROM "turns" t WHERE t."bot_id" = b."id"),
    b."updated_at"
  )
FROM "bots" b
WHERE EXISTS (SELECT 1 FROM "turns" t WHERE t."bot_id" = b."id")
   OR b."role" <> 'subagent';
--> statement-breakpoint
UPDATE "turns" AS turn
SET "conversation_id" = conversation."id"
FROM "conversations" AS conversation
WHERE conversation."bot_id" = turn."bot_id"
  AND turn."conversation_id" IS NULL;
