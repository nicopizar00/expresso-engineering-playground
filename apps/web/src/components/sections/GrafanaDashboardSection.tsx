"use client";

import { useEffect, useState } from "react";
import { EmptyState } from "@/components/system/EmptyState";
import { PageLoadingState } from "@/components/system/LoadingSkeleton";
import { grafanaDashboardUrl } from "@/lib/grafana/dashboards";

interface GrafanaDashboardSectionProps {
  uid: string;
  title: string;
  description: string;
}

export function GrafanaDashboardSection({
  uid,
  title,
  description,
}: GrafanaDashboardSectionProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: "no-store" } as const;

    async function checkGrafana() {
      try {
        await Promise.all(
          [
            "/grafana/api/health",
            `/grafana/api/dashboards/uid/${encodeURIComponent(uid)}`,
          ].map(async (url) => {
            const response = await fetch(url, options);
            if (!response.ok) throw new Error("Grafana request failed");
          }),
        );
        if (!controller.signal.aborted) setStatus("ready");
      } catch {
        if (!controller.signal.aborted) setStatus("unavailable");
        controller.abort();
      }
    }

    void checkGrafana();
    return () => controller.abort();
  }, [uid, attempt]);

  return (
    <section aria-label={title} className="flex h-full flex-col">
      <header className="mb-3">
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        <p className="text-xs text-muted-foreground">{description}</p>
      </header>
      {status === "loading" && <PageLoadingState message="Checking Grafana…" />}
      {status === "unavailable" && (
        <div data-testid="grafana-unavailable">
          <EmptyState
            variant="error"
            title="Dashboard unavailable"
            description="Grafana is not reachable. Start the stack with ./dev up, then reload."
            action={{
              label: "Retry",
              onClick: () => {
                setStatus("loading");
                setAttempt((previous) => previous + 1);
              },
            }}
          />
        </div>
      )}
      {status === "ready" && (
        <iframe
          data-testid="grafana-frame"
          title={title}
          src={grafanaDashboardUrl(uid)}
          className="block min-h-0 w-full flex-1 rounded-md border-0"
        />
      )}
    </section>
  );
}
