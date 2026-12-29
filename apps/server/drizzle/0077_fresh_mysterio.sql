CREATE TABLE "chatgpt_connection" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"host_id" text NOT NULL,
	"client_id" text NOT NULL,
	"subject" text NOT NULL,
	"email" text,
	"workspace" text,
	"scope" text NOT NULL,
	"model" text NOT NULL,
	"refresh_sealed" text NOT NULL,
	"access_sealed" text NOT NULL,
	"access_expires_at" timestamp (3) with time zone NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "chatgpt_host" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "device_login" ADD COLUMN "purpose" text DEFAULT 'login' NOT NULL;--> statement-breakpoint
ALTER TABLE "device_login" ADD COLUMN "deposit_hash" text;--> statement-breakpoint
ALTER TABLE "device_login" ADD COLUMN "deposit_used_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "chatgpt_connection" ADD CONSTRAINT "chatgpt_connection_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chatgpt_connection" ADD CONSTRAINT "chatgpt_connection_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chatgpt_host" ADD CONSTRAINT "chatgpt_host_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chatgpt_connection_user" ON "chatgpt_connection" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "chatgpt_connection_org" ON "chatgpt_connection" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chatgpt_host_org" ON "chatgpt_host" USING btree ("org_id");
--> statement-breakpoint
ALTER TABLE "chatgpt_connection" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chatgpt_connection" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "chatgpt_connection" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "chatgpt_connection" FOR ALL TO fs_system USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER TABLE "chatgpt_host" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chatgpt_host" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org ON "chatgpt_host" USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())));--> statement-breakpoint
CREATE POLICY system ON "chatgpt_host" FOR ALL TO fs_system USING (true) WITH CHECK (true);
