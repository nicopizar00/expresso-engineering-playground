import { expect, it } from "vitest";
import { GRAFANA_DASHBOARDS, grafanaDashboardUrl } from "./dashboards";

it("builds a kiosk URL under /grafana", () =>
  expect(grafanaDashboardUrl("expresso-health")).toBe(
    "/grafana/d/expresso-health?orgId=1&kiosk&theme=dark&refresh=10s",
  ));
it("maps tabs to the provisioned UIDs", () =>
  expect(GRAFANA_DASHBOARDS).toEqual({
    health: "expresso-health",
    load: "expresso-load",
  }));
