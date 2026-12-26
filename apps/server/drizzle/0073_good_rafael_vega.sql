-- A template covers several models, so the one model a row names becomes a list of one. The type
-- change reads the table itself, past row level security, so it needs no role of its own.
ALTER TABLE "command_template" RENAME COLUMN "profile" TO "profiles";--> statement-breakpoint
ALTER TABLE "command_template" ALTER COLUMN "profiles" SET DATA TYPE jsonb USING jsonb_build_array("profiles");--> statement-breakpoint
ALTER TABLE "command_template_run" RENAME COLUMN "profile" TO "profiles";--> statement-breakpoint
ALTER TABLE "command_template_run" ALTER COLUMN "profiles" SET DATA TYPE jsonb USING jsonb_build_array("profiles");--> statement-breakpoint
-- A template in the trash is the row as it was: a restore into the new table would find no models.
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "trash" SET "rows" = jsonb_set("rows", '{command_template}', (
    SELECT jsonb_agg((r - 'profile') || jsonb_build_object('profiles', jsonb_build_array(r->'profile')) ORDER BY n)
    FROM jsonb_array_elements("rows"->'command_template') WITH ORDINALITY AS a(r, n)))
  WHERE "kind" = 'command_template';--> statement-breakpoint
RESET ROLE;
