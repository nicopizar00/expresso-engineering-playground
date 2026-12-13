import { context, trace } from "@opentelemetry/api";
import type { Logger } from "@opentelemetry/api-logs";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
  InMemoryLogRecordExporter,
  LoggerProvider,
  SimpleLogRecordProcessor,
} from "@opentelemetry/sdk-logs";
import { BasicTracerProvider } from "@opentelemetry/sdk-trace-base";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OtelLogger } from "./otel-logger";

let exporter: InMemoryLogRecordExporter;
let provider: LoggerProvider;
let otelLogger: Logger;
let writes: string[];

beforeEach(() => {
  exporter = new InMemoryLogRecordExporter();
  provider = new LoggerProvider({
    processors: [new SimpleLogRecordProcessor(exporter)],
  });
  otelLogger = provider.getLogger("test");
  writes = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    writes.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await provider.shutdown();
});

it("emits a redacted INFO record with the Nest context", () => {
  new OtelLogger({ otelLogger }).log(
    "cart add session=abc qty=1",
    "CartService",
  );
  const [rec] = exporter.getFinishedLogRecords();
  expect(rec.body).toBe("cart add session=ba7816bf qty=1");
  expect(rec.severityText).toBe("INFO");
  expect(rec.attributes["log.context"]).toBe("CartService");
});

it("never writes the raw session id to stdout", () => {
  new OtelLogger({ otelLogger }).log(
    "cart add session=abc qty=1",
    "CartService",
  );
  expect(writes.join("")).not.toContain("session=abc");
  expect(writes.join("")).toContain("session=ba7816bf");
});

it("maps error to ERROR severity", () => {
  new OtelLogger({ otelLogger }).error(
    "boom",
    undefined,
    "HttpExceptionFilter",
  );
  expect(exporter.getFinishedLogRecords()[0].severityText).toBe("ERROR");
});

it("writes the same hashed session id from an object to stdout and OTLP", () => {
  new OtelLogger({ otelLogger }).log({ detail: "session=abc" }, "CartService");
  const stdout = writes.join("");
  const [record] = exporter.getFinishedLogRecords();

  expect(stdout).not.toContain("session=abc");
  expect(stdout).toContain("session=ba7816bf");
  expect(record.body).toBe("{ detail: 'session=ba7816bf' }");
  expect(record.attributes["log.context"]).toBe("CartService");
});

it("carries the active span's trace id", async () => {
  const manager = new AsyncLocalStorageContextManager().enable();
  const tracerProvider = new BasicTracerProvider();
  const span = tracerProvider.getTracer("test").startSpan("request");

  try {
    expect(context.setGlobalContextManager(manager)).toBe(true);
    await context.with(trace.setSpan(context.active(), span), async () => {
      await Promise.resolve();
      new OtelLogger({ otelLogger }).log("inside request");
    });
    expect(exporter.getFinishedLogRecords()[0].spanContext?.traceId).toBe(
      span.spanContext().traceId,
    );
  } finally {
    span.end();
    context.disable();
    await tracerProvider.shutdown();
  }
});
