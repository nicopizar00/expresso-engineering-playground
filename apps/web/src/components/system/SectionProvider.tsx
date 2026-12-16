"use client";

// The active section lives in ?tab= so bookmarks and browser history work.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  ReactNode,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";

import {
  parseSectionId,
  VISIBLE_SECTIONS,
  type SectionId,
} from "@/lib/sections/section-id";

export type { SectionId } from "@/lib/sections/section-id";

interface SectionContextValue {
  section: SectionId;
  setSection: (id: SectionId) => void;
}

const SectionContext = createContext<SectionContextValue | null>(null);

export function SectionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const section = parseSectionId(searchParams.get("tab"), VISIBLE_SECTIONS);

  const setSection = useCallback(
    (id: SectionId) => {
      router.push(`/?tab=${id}`);
    },
    [router],
  );

  const value = useMemo(() => ({ section, setSection }), [section, setSection]);

  return (
    <SectionContext.Provider value={value}>{children}</SectionContext.Provider>
  );
}

export function useSection(): SectionContextValue {
  const ctx = useContext(SectionContext);
  if (!ctx) {
    throw new Error("useSection must be used within a SectionProvider");
  }
  return ctx;
}
