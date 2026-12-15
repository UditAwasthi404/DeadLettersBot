ALTER TABLE "bots" ADD COLUMN "host_master" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "bots_one_host_master_per_account" ON "bots" ("account_id") WHERE "host_master" = true;
