CREATE TABLE "app"."secret_deliveries" (
	"id" uuid PRIMARY KEY,
	"project_id" uuid NOT NULL,
	"secret_id" uuid NOT NULL,
	"secret_name" text NOT NULL,
	"task_run_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"machine_id" text,
	"delivered_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."secrets" ADD COLUMN "send_to_workers" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "secret_deliveries_secret_id_delivered_at_idx" ON "app"."secret_deliveries" ("secret_id","delivered_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "secret_deliveries_delivered_at_idx" ON "app"."secret_deliveries" ("delivered_at");--> statement-breakpoint
ALTER TABLE "app"."secret_deliveries" ADD CONSTRAINT "secret_deliveries_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."secret_deliveries" ADD CONSTRAINT "secret_deliveries_secret_id_secrets_id_fkey" FOREIGN KEY ("secret_id") REFERENCES "app"."secrets"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."secret_deliveries" ADD CONSTRAINT "secret_deliveries_task_run_id_task_runs_id_fkey" FOREIGN KEY ("task_run_id") REFERENCES "app"."task_runs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."secrets" ADD CONSTRAINT "secrets_send_to_workers_kind_check" CHECK ("kind" = 'project_secret' or "send_to_workers" = false);