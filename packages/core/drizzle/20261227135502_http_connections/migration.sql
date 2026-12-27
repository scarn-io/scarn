-- HTTP connections (ADR 0040, plan decision 14). A connection gains a `kind`;
-- every existing row is `mcp` through the column default. An `http` row holds
-- its `http_definition` (read under `schema_version` 4). A key-signed `http`
-- row has no issuer or client registration; an OAuth `http` row has an issuer
-- and a confidential client. The check ties each column to its kind. Only MCP
-- rows stay unique per URL. Connection events gain `key_rejected`.
--
-- Locking: drizzle-kit runs a migration in one transaction, so the index
-- can't be built `CONCURRENTLY`. ADD COLUMN with a constant default and DROP
-- NOT NULL are metadata-only. Rebuilding the unique index and checking the
-- new constraint scan the table under its ACCESS EXCLUSIVE lock; the table
-- holds a few rows per project, so both take milliseconds.
CREATE TYPE "managed_connection_kind" AS ENUM('mcp', 'http');--> statement-breakpoint
ALTER TYPE "managed_connection_event_type" ADD VALUE 'key_rejected';--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD COLUMN "kind" "managed_connection_kind" DEFAULT 'mcp'::"managed_connection_kind" NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD COLUMN "http_definition" jsonb;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ALTER COLUMN "issuer_origin" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ALTER COLUMN "client_registration" DROP NOT NULL;--> statement-breakpoint
DROP INDEX "app"."managed_mcp_connections_project_resource_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "managed_mcp_connections_project_resource_unique" ON "app"."managed_mcp_connections" ("project_id","resource") WHERE "kind" = 'mcp';--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_connections" ADD CONSTRAINT "managed_mcp_connections_kind_shape_check" CHECK (("kind" = 'mcp' and "issuer_origin" is not null and "client_registration" is not null and "http_definition" is null)
        or ("kind" = 'http' and "issuer_origin" is null and "client_registration" is null and "supplied_client_id" is null and "supplied_redirect_uri" is null and "http_definition" is not null)
        or ("kind" = 'http' and "issuer_origin" is not null and "client_registration" = 'confidential' and "supplied_client_id" is null and "supplied_redirect_uri" is null and "http_definition" is not null and "key_fields" is null));