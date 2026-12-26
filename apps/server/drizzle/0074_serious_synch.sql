CREATE TABLE "oauth_pending" (
	"org_id" text NOT NULL,
	"hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"client_name" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"code_challenge" text NOT NULL,
	"resource" text NOT NULL,
	"access" text NOT NULL,
	"state" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"used_at" timestamp (3) with time zone
);
--> statement-breakpoint
ALTER TABLE "oauth_pending" ADD CONSTRAINT "oauth_pending_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_pending" ADD CONSTRAINT "oauth_pending_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "oauth_pending_user" ON "oauth_pending" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "oauth_pending_expiry" ON "oauth_pending" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "oauth_pending_org" ON "oauth_pending" USING btree ("org_id");
--> statement-breakpoint
ALTER TABLE "oauth_pending" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "oauth_pending" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "oauth_pending" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "oauth_pending" FOR ALL TO fs_system USING (true) WITH CHECK (true);
