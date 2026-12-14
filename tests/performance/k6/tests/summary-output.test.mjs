import assert from "node:assert/strict";
import test from "node:test";

import { build } from "esbuild";

const [{ text: bundledReport }] = (
  await build({
    entryPoints: ["support/report.ts"],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
  })
).outputFiles;
const report = await import(
  `data:text/javascript;base64,${Buffer.from(bundledReport).toString("base64")}`
);

const summaryData = {
  metrics: {
    iterations: {
      type: "counter",
      contains: "default",
      values: { count: 2, rate: 1 },
    },
  },
  options: {
    summaryTimeUnit: "ms",
    summaryTrendStats: ["avg", "min", "med", "max", "p(90)", "p(95)"],
  },
  root_group: { name: "", checks: [], groups: [] },
  state: { testRunDurationMs: 2_000 },
};

const httpMeta = {
  title: "Fixture",
  testType: "smoke",
  targetUrl: "http://target",
  channel: "http",
  percentile: 90,
};

const browserMeta = {
  ...httpMeta,
  testType: "browser",
  channel: "browser",
  percentile: 75,
};

test("summary outputs retain HTML and JSON while restoring default text stdout", () => {
  const outputs = report.buildSummaryOutputs(
    summaryData,
    httpMeta,
    "/reports/fixture.html",
    "/reports/fixture.json",
  );

  assert.match(outputs.stdout, /iterations/);
  assert.match(outputs["/reports/fixture.html"], /Fixture/);
  assert.equal(JSON.parse(outputs["/reports/fixture.json"]).totalRequests, 0);
});

const browserOnlyData = {
  ...summaryData,
  options: {
    ...summaryData.options,
    summaryTrendStats: ["avg", "min", "med", "max", "p(75)"],
  },
  metrics: {
    checks: {
      type: "rate",
      contains: "default",
      values: { rate: 1, passes: 4, fails: 0 },
    },
    browser_http_req_failed: {
      type: "rate",
      contains: "default",
      values: { rate: 1 / 43, passes: 1, fails: 42 },
    },
    browser_http_req_duration: {
      type: "trend",
      contains: "time",
      values: {
        avg: 48.48,
        min: 7.47,
        med: 27.51,
        max: 264.89,
        "p(75)": 73.25,
      },
    },
  },
  state: { testRunDurationMs: 5_000 },
};

test("browser runs summarize browser_http_* metrics instead of defaulting to zero/100% errors", () => {
  const json = report.buildSummaryJson(browserOnlyData, browserMeta);
  assert.equal(json.totalRequests, 43);
  assert.equal(json.errorRate, 1 / 43);
  assert.equal(json.latencyPercentile, 75);
  assert.equal(json.latencyMs, 73.25);

  const html = report.buildHtml(browserOnlyData, browserMeta);
  assert.match(html, /<td>Total requests<\/td><td>43<\/td>/);
  assert.match(html, /<td>Request rate<\/td><td>8\.60 req\/s<\/td>/);
  assert.match(html, /<td>p75 response time<\/td><td>73\.25 ms<\/td>/);
  assert.match(html, /<td>Error rate<\/td><td>2\.33%<\/td>/);
});

test("HTTP runs use HTTP metrics when both channels are present", () => {
  const data = {
    ...browserOnlyData,
    metrics: {
      ...browserOnlyData.metrics,
      http_reqs: {
        type: "counter",
        contains: "default",
        values: { count: 15, rate: 3 },
      },
      http_req_failed: {
        type: "rate",
        contains: "default",
        values: { rate: 0, passes: 0, fails: 15 },
      },
      http_req_duration: {
        type: "trend",
        contains: "time",
        values: { avg: 9, "p(90)": 16.5, "p(95)": 21 },
      },
    },
  };
  const json = report.buildSummaryJson(data, httpMeta);
  assert.equal(json.totalRequests, 15);
  assert.equal(json.errorRate, 0);
  assert.equal(json.latencyPercentile, 90);
  assert.equal(json.latencyMs, 16.5);
});

test("the JSON summary records every threshold result and the metrics k6 emitted", () => {
  const data = {
    ...summaryData,
    metrics: {
      ...summaryData.metrics,
      http_req_failed: {
        type: "rate",
        contains: "default",
        values: { rate: 0, passes: 0, fails: 4 },
        thresholds: { "rate<0.01": { ok: true } },
      },
      http_req_duration: {
        type: "trend",
        contains: "time",
        values: { "p(90)": 1200, "p(95)": 1500 },
        thresholds: { "p(95)<1000": { ok: false } },
      },
    },
  };
  const outputs = report.buildSummaryOutputs(
    data,
    httpMeta,
    "/r/x.html",
    "/r/x.json",
  );
  const json = JSON.parse(outputs["/r/x.json"]);

  assert.deepEqual(json.thresholds, [
    { metric: "http_req_duration", expression: "p(95)<1000", ok: false },
    { metric: "http_req_failed", expression: "rate<0.01", ok: true },
  ]);
  assert.equal(json.passed, false);
  assert.deepEqual(json.emittedMetrics, [
    "http_req_duration",
    "http_req_failed",
    "iterations",
  ]);
});

test("a run without thresholds records an empty list, not a missing field", () => {
  const outputs = report.buildSummaryOutputs(
    summaryData,
    httpMeta,
    "/r/y.html",
    "/r/y.json",
  );
  const json = JSON.parse(outputs["/r/y.json"]);
  assert.deepEqual(json.thresholds, []);
  assert.deepEqual(json.emittedMetrics, ["iterations"]);
});

test("environment override drops the channel percentile", () => {
  const data = {
    ...summaryData,
    options: {
      ...summaryData.options,
      summaryTrendStats: ["avg", "p(95)"],
    },
    metrics: {
      ...summaryData.metrics,
      http_req_duration: {
        type: "trend",
        contains: "time",
        values: { avg: 10, "p(95)": 15 },
        thresholds: { "p(90)<1000": { ok: true } },
      },
    },
  };
  const outputs = report.buildSummaryOutputs(
    data,
    httpMeta,
    "/r/override.html",
    "/r/override.json",
  );
  const json = JSON.parse(outputs["/r/override.json"]);
  assert.equal(json.latencyPercentile, 90);
  assert.equal(json.latencyMs, null);
  assert.equal(json.passed, true);
  assert.match(outputs["/r/override.html"], /p90 response time<\/td><td>n\/a/);
  assert.match(outputs.stdout, /p90 duration: n\/a/);
});
