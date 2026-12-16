import "reflect-metadata";

import type { LogLevel } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { initTelemetry } from "./common/telemetry";
import { parseTrustProxyHops } from "./common/trust-proxy";

// Bootstrap order matters.
//   1. Start telemetry before dynamically importing Nest and AppModule so the
//      SDK can instrument HTTP, Express, and pg as they load.
//   2. Create the Nest app with buffered logs and install OtelLogger.
//   3. Apply global pipes, interceptors, and filters.
//   4. Listen on PORT (default 3001).
export async function bootstrap(): Promise<void> {
  initTelemetry();

  const { Logger, ValidationPipe } = await import("@nestjs/common");
  const { NestFactory } = await import("@nestjs/core");
  const { AppModule } = await import("./app.module");
  const { HttpExceptionFilter } =
    await import("./common/http-exception.filter");
  const { LoggingInterceptor } = await import("./common/logging.interceptor");
  const { OtelLogger } = await import("./common/otel-logger");

  const logLevels: LogLevel[] = ["log", "warn", "error", "debug"];

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    logger: logLevels,
  });
  app.set("trust proxy", parseTrustProxyHops(process.env.TRUST_PROXY_HOPS));

  const logger = new OtelLogger();
  logger.setLogLevels(logLevels);
  app.useLogger(logger);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalInterceptors(new LoggingInterceptor());
  app.useGlobalFilters(new HttpExceptionFilter());

  // Allow the local web app (port 3000) to call the BFF in development.
  // Restrict origins via CORS_ORIGIN env var when needed.
  app.enableCors({
    origin: process.env.CORS_ORIGIN ?? "*",
  });

  // TODO: mount @nestjs/swagger at /docs once packages/contracts is wired.

  const port = Number(process.env.PORT ?? 3001);
  await app.listen(port);
  new Logger("Bootstrap").log(`BFF listening on :${port}`);
}

if (require.main === module) {
  void bootstrap().catch((err) => {
    // Last-resort logger: Nest may not be up yet.
    // eslint-disable-next-line no-console
    console.error("Fatal bootstrap error", err);
    process.exit(1);
  });
}
