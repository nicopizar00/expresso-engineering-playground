export const SECTION_IDS = ["catalog", "orders", "health", "load"] as const;

export type SectionId = (typeof SECTION_IDS)[number];

// These sections only embed Grafana dashboards.
const GRAFANA_SECTIONS: readonly SectionId[] = ["health", "load"];

export function visibleSections(hideGrafana: boolean): readonly SectionId[] {
  return hideGrafana
    ? SECTION_IDS.filter((id) => !GRAFANA_SECTIONS.includes(id))
    : SECTION_IDS;
}

// Set where no Grafana is deployed. Next.js inlines the value at build time.
export const VISIBLE_SECTIONS = visibleSections(
  process.env.NEXT_PUBLIC_HIDE_GRAFANA === "true",
);

export function parseSectionId(
  value: string | null,
  visible: readonly SectionId[] = SECTION_IDS,
): SectionId {
  return visible.find((id) => id === value) ?? "catalog";
}
