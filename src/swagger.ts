import { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { loadEnv } from "./config/env.js";

export function setupSwagger(app: INestApplication): { uiUrl: string; jsonUrl: string } | null {
  const env = loadEnv();
  const flag = (process.env.SWAGGER_ENABLED ?? "true").toLowerCase();
  if (flag === "false" || flag === "0") return null;

  // Build environment-aware server URL (origin only, no path prefix).
  // NestJS adds app.setGlobalPrefix('api/v1') to all OpenAPI paths, so the
  // server URL must NOT include /api/v1 — otherwise it would be doubled.
  let serverUrl: string;
  if (env.NODE_ENV === "production") {
    serverUrl = env.PUBLIC_API_BASE_URL ?? "https://droo-server-production.up.railway.app";
  } else {
    serverUrl = `http://localhost:${env.PORT}`;
  }

  // Strip any trailing path (e.g. /api/v1) so the server URL is origin-only.
  try {
    const parsed = new URL(serverUrl);
    serverUrl = parsed.origin;
  } catch {
    // Not a valid URL — use as-is.
  }

  const config = new DocumentBuilder()
    .setTitle("D-Arrow Platform Admin API")
    .setDescription("D-Arrow NestJS backend API")
    .setVersion("1.0.0")
    .addServer(serverUrl, env.NODE_ENV === "production" ? "Production" : "Local development")
    .addBearerAuth(
      {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "Access token from POST /api/v1/auth/login",
      },
      "bearer",
    )
    .addTag("Platform", "Platform administration endpoints")
    .addTag("Auth", "Authentication endpoints")
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    operationIdFactory: (_controllerKey, methodKey) => methodKey,
  });

  const prefix = "api/v1";
  const uiPath = `${prefix}/docs`;
  SwaggerModule.setup(uiPath, app, document, {
    swaggerOptions: { persistAuthorization: true, displayRequestDuration: true, filter: true },
    customSiteTitle: "D-Arrow API Docs",
  });

  return {
    uiUrl: `http://localhost:${env.PORT}/${uiPath}`,
    jsonUrl: `http://localhost:${env.PORT}/${prefix}/docs-json`,
  };
}