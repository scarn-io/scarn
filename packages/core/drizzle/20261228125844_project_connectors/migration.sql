CREATE TABLE "app"."project_connectors" (
	"id" uuid PRIMARY KEY,
	"project_id" uuid NOT NULL,
	"connector_id" text NOT NULL,
	"definition" jsonb NOT NULL,
	"schema_version" integer NOT NULL,
	"content_hash" text NOT NULL,
	"pushed_at" timestamp with time zone NOT NULL,
	"pushed_by_user_id" uuid NOT NULL,
	"orphaned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_connectors_schema_version_check" CHECK ("schema_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD COLUMN "project_connector_id" uuid;--> statement-breakpoint
CREATE INDEX "managed_mcp_connections_project_connector_id_idx" ON "app"."managed_mcp_connections" ("project_connector_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_connectors_project_connector_unique" ON "app"."project_connectors" ("project_id","connector_id");--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD CONSTRAINT "managed_mcp_connections_rhzXjJUjW6sn_fkey" FOREIGN KEY ("project_connector_id") REFERENCES "app"."project_connectors"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."project_connectors" ADD CONSTRAINT "project_connectors_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD CONSTRAINT "managed_mcp_connections_source_check" CHECK (not ("preset" is not null and "project_connector_id" is not null));