ALTER TYPE "secret_kind" ADD VALUE 'user_secret';--> statement-breakpoint
ALTER TYPE "managed_connection_event_type" ADD VALUE 'key_saved';--> statement-breakpoint
CREATE TABLE "app"."managed_oauth_confidential_clients" (
	"connector_id" text PRIMARY KEY,
	"client_id" text NOT NULL,
	"secret_ciphertext" bytea NOT NULL,
	"secret_iv" bytea NOT NULL,
	"secret_auth_tag" bytea NOT NULL,
	"secret_key_version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."machine_projects" ADD COLUMN "connector_overrides_json" jsonb;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD COLUMN "method" text DEFAULT 'oauth' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD COLUMN "option_choices" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD COLUMN "key_fields" jsonb;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD COLUMN "key_headers" jsonb;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD COLUMN "schema_version" integer NOT NULL DEFAULT 1;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ALTER COLUMN "schema_version" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_launch_connections" ALTER COLUMN "grant_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD CONSTRAINT "managed_mcp_connections_schema_version_check" CHECK ("schema_version" >= 1);--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD CONSTRAINT "managed_mcp_connections_key_fields_shape_check" CHECK (("key_headers" is null or "key_fields" is not null) and ("key_fields" is null or ("active_grant_id" is null and "candidate_grant_id" is null and "state" in ('ready', 'reconnect_required'))));--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" DROP CONSTRAINT "managed_mcp_connections_state_shape_check", ADD CONSTRAINT "managed_mcp_connections_state_shape_check" CHECK (("state" = 'disconnected' and "active_grant_id" is null and "candidate_grant_id" is null and "connected_by_user_id" is null)
        or ("state" = 'connecting' and "active_grant_id" is null and "candidate_grant_id" is null and "connected_by_user_id" is null and "reason_code" is null)
        or ("state" = 'awaiting_confirmation' and "active_grant_id" is null and "candidate_grant_id" is not null and "connected_by_user_id" is null and "reason_code" is null)
        or ("state" = 'ready' and "active_grant_id" is not null and "candidate_grant_id" is null and "connected_by_user_id" is not null and "reason_code" is null)
        or ("state" = 'ready_with_pending_reconnect' and "active_grant_id" is not null and "candidate_grant_id" is not null and "connected_by_user_id" is not null and "reason_code" is null)
        or ("state" = 'reconnect_required' and "active_grant_id" is not null and "connected_by_user_id" is not null and "reason_code" is not null)
        or ("state" = 'ready' and "key_fields" is not null and "active_grant_id" is null and "candidate_grant_id" is null and "connected_by_user_id" is not null and "reason_code" is null)
        or ("state" = 'reconnect_required' and "key_fields" is not null and "active_grant_id" is null and "candidate_grant_id" is null and "connected_by_user_id" is not null and "reason_code" is not null));