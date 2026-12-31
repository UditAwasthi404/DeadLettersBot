-- One conversation per bot: turns belong to the bot directly.
-- External Slack/Teams threads stay isolated through a marker on the turn.
UPDATE "turns" AS turn
SET "input" = turn."input" || jsonb_build_object(
  'channelThread',
  split_part(turn."input"->>'nonce', ':', 1) || ':legacy-' || turn."conversation_id"::text
)
WHERE turn."conversation_id" IS NOT NULL
  AND (turn."input"->>'nonce' LIKE 'slack:%' OR turn."input"->>'nonce' LIKE 'teams:%');
--> statement-breakpoint
-- Branch copies duplicate turns that now live in the same conversation.
DELETE FROM "steps" WHERE "turn_id" IN (
  SELECT t."id" FROM "turns" t
  WHERE t."run_id" LIKE 'branch-%'
    AND NOT EXISTS (SELECT 1 FROM "audit_log" a WHERE a."turn_id" = t."id")
    AND NOT EXISTS (SELECT 1 FROM "memories" m WHERE m."source_turn_id" = t."id")
    AND NOT EXISTS (SELECT 1 FROM "subagents" s WHERE t."id" IN (s."parent_turn_id", s."child_turn_id", s."completion_turn_id"))
    AND NOT EXISTS (SELECT 1 FROM "memory_extraction_jobs" j WHERE j."turn_id" = t."id")
    AND NOT EXISTS (SELECT 1 FROM "memory_evidence" j WHERE j."turn_id" = t."id")
    AND NOT EXISTS (SELECT 1 FROM "memory_synthesis_jobs" j WHERE j."turn_id" = t."id")
    AND NOT EXISTS (SELECT 1 FROM "memory_review_suggestions" j WHERE j."turn_id" = t."id")
);
--> statement-breakpoint
DELETE FROM "turns" t
WHERE t."run_id" LIKE 'branch-%'
  AND NOT EXISTS (SELECT 1 FROM "steps" st WHERE st."turn_id" = t."id")
  AND NOT EXISTS (SELECT 1 FROM "audit_log" a WHERE a."turn_id" = t."id")
  AND NOT EXISTS (SELECT 1 FROM "memories" m WHERE m."source_turn_id" = t."id")
  AND NOT EXISTS (SELECT 1 FROM "subagents" s WHERE t."id" IN (s."parent_turn_id", s."child_turn_id", s."completion_turn_id"))
  AND NOT EXISTS (SELECT 1 FROM "memory_extraction_jobs" j WHERE j."turn_id" = t."id")
  AND NOT EXISTS (SELECT 1 FROM "memory_evidence" j WHERE j."turn_id" = t."id")
  AND NOT EXISTS (SELECT 1 FROM "memory_synthesis_jobs" j WHERE j."turn_id" = t."id")
  AND NOT EXISTS (SELECT 1 FROM "memory_review_suggestions" j WHERE j."turn_id" = t."id");
--> statement-breakpoint
DROP INDEX IF EXISTS "turns_conversation_id_idx";
--> statement-breakpoint
ALTER TABLE "turns" DROP COLUMN "conversation_id";
--> statement-breakpoint
DROP TABLE "conversations";
--> statement-breakpoint
CREATE INDEX "turns_bot_created_idx" ON "turns" USING btree ("bot_id","created_at");
