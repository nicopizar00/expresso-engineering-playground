export const SECTION_IDS = ["catalog", "orders", "health", "load"] as const;

export type SectionId = (typeof SECTION_IDS)[number];

export function parseSectionId(value: string | null): SectionId {
  return SECTION_IDS.find((id) => id === value) ?? "catalog";
}
