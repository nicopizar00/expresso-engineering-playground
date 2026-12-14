import { inspect } from "node:util";
import { ConsoleLogger, type LogLevel } from "@nestjs/common";
import { context } from "@opentelemetry/api";
import { logs, SeverityNumber, type Logger } from "@opentelemetry/api-logs";
import { redactSessionIds } from "./redact";

const severities = {
  log: { severityNumber: SeverityNumber.INFO, severityText: "INFO" },
  error: { severityNumber: SeverityNumber.ERROR, severityText: "ERROR" },
  warn: { severityNumber: SeverityNumber.WARN, severityText: "WARN" },
  debug: { severityNumber: SeverityNumber.DEBUG, severityText: "DEBUG" },
  verbose: { severityNumber: SeverityNumber.TRACE, severityText: "TRACE" },
  fatal: { severityNumber: SeverityNumber.FATAL, severityText: "FATAL" },
} satisfies Record<
  LogLevel,
  { severityNumber: SeverityNumber; severityText: string }
>;

function redactArgument(value: unknown): unknown {
  return typeof value === "string" ? redactSessionIds(value) : value;
}

export class OtelLogger extends ConsoleLogger {
  private readonly otelLogger: Logger;

  constructor(options?: { otelLogger?: Logger }) {
    super();
    this.otelLogger = options?.otelLogger ?? logs.getLogger("bff");
  }

  override log(message: unknown, ...optionalParams: unknown[]): void {
    super.log(redactArgument(message), ...optionalParams.map(redactArgument));
  }

  override error(message: unknown, ...optionalParams: unknown[]): void {
    super.error(redactArgument(message), ...optionalParams.map(redactArgument));
  }

  override warn(message: unknown, ...optionalParams: unknown[]): void {
    super.warn(redactArgument(message), ...optionalParams.map(redactArgument));
  }

  override debug(message: unknown, ...optionalParams: unknown[]): void {
    super.debug(redactArgument(message), ...optionalParams.map(redactArgument));
  }

  override verbose(message: unknown, ...optionalParams: unknown[]): void {
    super.verbose(
      redactArgument(message),
      ...optionalParams.map(redactArgument),
    );
  }

  override fatal(message: unknown, ...optionalParams: unknown[]): void {
    super.fatal(redactArgument(message), ...optionalParams.map(redactArgument));
  }

  protected override printMessages(
    messages: unknown[],
    logContext = "",
    level: LogLevel = "log",
    stream?: "stdout" | "stderr",
  ): void {
    // Nest has resolved the message arguments, stack trace, and context here.
    const safeMessages = messages.map((message) => {
      if (typeof message !== "object" || message === null) {
        return message;
      }

      // Quotes added by inspect delimit values and are outside the session ID.
      return inspect(message, { customInspect: false }).replace(
        /session=[^\s,;&"'`]+/g,
        redactSessionIds,
      );
    });

    super.printMessages(safeMessages, logContext, level, stream);

    for (const message of safeMessages) {
      this.otelLogger.emit({
        ...severities[level],
        body:
          typeof message === "string"
            ? message
            : redactSessionIds(inspect(message)),
        attributes: { "log.context": logContext },
        context: context.active(),
      });
    }
  }
}
