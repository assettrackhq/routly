ALTER TABLE "command_template_run" ADD COLUMN "by_name" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "command_template_target" ADD COLUMN "matched" jsonb;