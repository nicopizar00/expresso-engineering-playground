"use client";

import { useEffect, useState } from "react";
import { useSWRConfig } from "swr";
import {
  getMockScenario,
  setMockScenario,
  type MockScenario,
} from "@/lib/api/expresso-api";
import { DEMO_SCENARIOS } from "@/lib/demo/scenarios";

export function DemoScenarioSelect() {
  const [scenario, setScenario] = useState<MockScenario>("happy");
  const { mutate: globalMutate } = useSWRConfig();

  useEffect(() => {
    setScenario(getMockScenario());
  }, []);

  function handleScenarioChange(value: MockScenario) {
    setMockScenario(value);
    setScenario(value);
    void globalMutate(() => true, undefined, { revalidate: true });
  }

  return (
    <select
      aria-label="Demo scenario"
      className="min-h-8 rounded-md border border-current px-2"
      value={scenario}
      onChange={(event) =>
        handleScenarioChange(event.currentTarget.value as MockScenario)
      }
    >
      {DEMO_SCENARIOS.map(({ value, label, description }) => (
        <option key={value} value={value} title={description}>
          {label}
        </option>
      ))}
    </select>
  );
}
