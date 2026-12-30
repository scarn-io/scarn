CREATE TYPE "managed_launch_served_by" AS ENUM('connection', 'github_app');--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_launch_connections" ADD COLUMN "served_by" "managed_launch_served_by" DEFAULT 'connection'::"managed_launch_served_by" NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_launch_connections" ALTER COLUMN "connection_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."managed_mcp_launch_connections" ADD CONSTRAINT "managed_mcp_launch_connections_served_by_check" CHECK (("served_by" = 'connection') = ("connection_id" is not null));