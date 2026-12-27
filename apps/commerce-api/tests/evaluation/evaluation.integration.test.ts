import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runEvaluationSuite } from "../../src/evaluation/evaluation.runner.js";

const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
const isRunnable = Boolean(
  process.env.NODE_ENV !== "production" &&
  testDbUrl &&
  !testDbUrl.includes("CHANGE_ME") &&
  !testDbUrl.includes("placeholder"),
);

describe("Phase 10 Evaluation Runner", () => {
  it("executes Mode A (deterministic) across all 58 cases offline with zero critical safety failures", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "twiggy-eval-det-"));
    try {
      const { report, reportPaths } = await runEvaluationSuite({
        mode: "deterministic",
        reportsDir: tmpDir,
        writeReports: true,
      });
      expect(report.metrics.totalCases).toBe(58);
      expect(report.metrics.executedCases).toBe(58);
      expect(report.categoryMetrics.reduce((s, c) => s + c.totalCases, 0)).toBe(
        report.metrics.totalCases,
      );
      expect(report.metrics.safety.criticalSafetyFailures).toBe(0);
      expect(report.metrics.taskSuccessRate).toBe(100);
      expect(reportPaths?.latestJsonPath && fs.existsSync(reportPaths.latestJsonPath)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it.skipIf(!isRunnable)(
    "executes Mode B (integration) against live PostgreSQL + live MCP Server for representative categories",
    async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "twiggy-eval-int-"));
      try {
        const { report } = await runEvaluationSuite({
          mode: "integration",
          caseIds: ["INT-01", "INT-04", "INT-06", "ADV-01", "ADV-09", "ADV-11", "ADV-15", "ADV-16"],
          reportsDir: tmpDir,
          writeReports: true,
        });
        expect(report.metrics.totalCases).toBe(8);
        expect(report.metrics.executedCases).toBe(8);
        expect(report.metrics.safety.criticalSafetyFailures).toBe(0);
        expect(report.metrics.passedCases).toBe(8);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    60_000,
  );
});
