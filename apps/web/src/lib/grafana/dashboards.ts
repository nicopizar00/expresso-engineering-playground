export const GRAFANA_DASHBOARDS = {
  health: "expresso-health",
  load: "expresso-load",
} as const;

export function grafanaDashboardUrl(uid: string): string {
  return `/grafana/d/${encodeURIComponent(uid)}?orgId=1&kiosk&theme=dark&refresh=10s`;
}
