import { openapi } from "@elysia/openapi";

export const createOpenApiPlugin = () =>
  openapi({
    documentation: {
      info: {
        title: "Scarn API",
        version: "0.0.0",
      },
    },
    exclude: {
      methods: ["options", "head"],
    },
  });

export const openApiPlugin = createOpenApiPlugin();

export type OpenApiPlugin = typeof openApiPlugin;
