import type { InferenceTool } from "@agentos/inference";
import { z } from "zod";

export const PUBLISH_APP_PARAMETERS = z.object({
  slug: z.string().min(2).max(40).describe("URL-safe lowercase app slug, e.g. 'sales-tracker'"),
  title: z.string().min(1).max(120).describe("Human-readable app title"),
  files: z
    .array(
      z.object({
        path: z
          .string()
          .min(1)
          .max(180)
          .describe("Relative asset path, e.g. 'index.html' or 'app.js'"),
        content: z.string().describe("UTF-8 source content of the asset"),
        contentType: z.string().optional(),
      }),
    )
    .min(1)
    .max(50),
});

export const PublishAppTool: InferenceTool = {
  name: "PublishApp",
  description:
    "Publish an interactive hosted web app (HTML/CSS/JS) on an isolated app origin with a dedicated Postgres records API (`GET/POST ./api/records`). Secrets are scanned and blocked before publication.",
  parameters: PUBLISH_APP_PARAMETERS,
};
