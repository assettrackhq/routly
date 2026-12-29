-- Until now a run's commands were queued after the run was stored, so a server stopped in between
-- left units with neither a command nor a refusal. A run is stored whole from here on; this ends the
-- ones already cut short. A command that names its target was queued and only its link was lost.
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "command_template_target" t SET "command_id" = c."id"
  FROM "unit_command" c
  WHERE c."template_target_id" = t."id" AND t."compatible" AND t."command_id" IS NULL;--> statement-breakpoint
-- What the person confirmed about the queue was not stored with the run, so sending now is not known
-- to be safe. A target whose unit is gone is left alone: its command may have been deleted with it.
UPDATE "command_template_target" t SET "compatible" = false,
    "refusal" = 'The send was cut short before this unit''s command was queued. No command was sent.'
  WHERE t."compatible" AND t."command_id" IS NULL
    AND EXISTS (SELECT 1 FROM "vehicle" v WHERE v."id" = t."unit_id")
    AND NOT EXISTS (SELECT 1 FROM "unit_command" c WHERE c."template_target_id" = t."id");--> statement-breakpoint
RESET ROLE;
