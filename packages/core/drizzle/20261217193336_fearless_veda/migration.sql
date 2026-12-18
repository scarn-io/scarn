DROP TABLE "app"."notification_rules";--> statement-breakpoint
DELETE FROM "app"."notification_deliveries" WHERE "channel" IN ('email', 'slack');--> statement-breakpoint
ALTER TYPE "notification_channel" RENAME TO "notification_channel_old";--> statement-breakpoint
CREATE TYPE "notification_channel" AS ENUM('in_app', 'work_item_platform_comment');--> statement-breakpoint
ALTER TABLE "app"."notification_deliveries" ALTER COLUMN "channel" SET DATA TYPE "notification_channel" USING "channel"::text::"notification_channel";--> statement-breakpoint
DROP TYPE "notification_channel_old";
