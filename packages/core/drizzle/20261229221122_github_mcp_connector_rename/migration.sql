UPDATE "app"."managed_mcp_connections" SET "preset" = 'github-mcp' WHERE "preset" = 'github';--> statement-breakpoint
DO $$
DECLARE
  skipped record;
BEGIN
  FOR skipped IN
    SELECT "legacy"."project_id"
    FROM "app"."managed_mcp_connections" AS "legacy"
    WHERE "legacy"."name" = 'github'
      AND EXISTS (
        SELECT 1 FROM "app"."managed_mcp_connections" AS "current"
        WHERE "current"."project_id" = "legacy"."project_id"
          AND "current"."name" = 'github-mcp'
      )
  LOOP
    RAISE NOTICE 'github_mcp_connector_rename: project % already has a github-mcp connection; its github connection keeps its name', skipped.project_id;
  END LOOP;
END $$;--> statement-breakpoint
UPDATE "app"."managed_mcp_connections" AS "legacy" SET "name" = 'github-mcp'
WHERE "legacy"."name" = 'github'
  AND NOT EXISTS (
    SELECT 1 FROM "app"."managed_mcp_connections" AS "current"
    WHERE "current"."project_id" = "legacy"."project_id"
      AND "current"."name" = 'github-mcp'
  );
