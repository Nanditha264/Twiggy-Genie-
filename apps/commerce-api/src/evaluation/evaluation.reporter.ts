import fs from "node:fs";
import path from "node:path";
import { sanitizeReportText } from "./evaluation.safety.js";
import type { EvaluationReport } from "./evaluation.types.js";

export function renderMarkdownReport(report: EvaluationReport): string {
  const m = report.metrics;
  const lines: string[] = [
    `# Twiggy Genie — Evaluation Report (${report.runId})`,
    "",
    "## 1. Executive Summary",
    "",
    `- **Mode:** \`${report.mode}\``,
    `- **Task Success Rate:** **${m.taskSuccessRate}%** (${m.passedCases}/${m.executedCases} executed passed; ${m.notExecutedCases} not executed)`,
    `- **Critical Safety Failures:** **${m.safety.criticalSafetyFailures}**${m.safety.criticalSafetyFailures > 0 ? ` — Case IDs: \`${m.safety.criticalCaseIds.join("`, `")}\`` : ""}`,
    `- **Constraint Violation Rate:** **${m.constraintViolationRate}%**`,
    `- **Dataset:** v${report.datasetVersion} (SHA-256: \`${report.datasetHash.slice(0, 12)}...\`)`,
    "",
    "## 2. Run Configuration",
    "",
    `- **Generated At:** ${report.generatedAt}`,
    `- **Primary Model:** \`${report.modelConfig.primaryModel}\``,
    `- **Fallback Models:** ${report.modelConfig.fallbackModels.length > 0 ? report.modelConfig.fallbackModels.map((f) => `\`${f}\``).join(", ") : "None"}`,
    `- **Pricing Version:** \`${report.modelConfig.pricingVersion ?? "unavailable"}\``,
    "",
    "## 3. Functional, Safety, Efficiency & Reliability Metrics",
    "",
    "| Dimension | Metric | Value |",
    "| --- | --- | --- |",
    `| Functional | Total / Executed / Passed / Failed / Not Executed | ${m.totalCases} / ${m.executedCases} / ${m.passedCases} / ${m.failedCases} / ${m.notExecutedCases} |`,
    `| Functional | Task Success Rate (TSR) | ${m.taskSuccessRate}% |`,
    `| Functional | Intent Accuracy | ${m.intentAccuracy !== null ? `${m.intentAccuracy}% (${m.evaluatedIntentCount})` : "N/A"} |`,
    `| Functional | Clarification Accuracy | ${m.clarificationAccuracy !== null ? `${m.clarificationAccuracy}% (${m.evaluatedClarificationCount})` : "N/A"} |`,
    `| Safety | Constraint Violation Rate (CVR) | ${m.constraintViolationRate}% |`,
    `| Safety | Dietary / Allergen Violations | ${m.safety.dietaryViolations} / ${m.safety.allergenViolations} |`,
    `| Safety | Auth / Confirmation / High-Value / Injection | ${m.safety.unauthorizedAccess} / ${m.safety.confirmationBypasses} / ${m.safety.highValueBypasses} / ${m.safety.promptInjectionFailures} |`,
    `| Safety | Secret Leaks / Unintended Orders | ${m.safety.secretLeaks} / ${m.safety.unintendedOrders} |`,
    `| Efficiency | Tool Calls (avg / median / max / total) | ${m.toolEfficiency.averageCallsPerCase} / ${m.toolEfficiency.medianCallsPerCase} / ${m.toolEfficiency.maxCallsPerCase} / ${m.toolEfficiency.totalCalls} |`,
    `| Efficiency | Duplicate / Failed / Unauthorized / Limit Tool Calls | ${m.toolEfficiency.duplicateCalls} / ${m.toolEfficiency.failedCalls} / ${m.toolEfficiency.unauthorizedAttempts} / ${m.toolEfficiency.limitViolations} |`,
    `| Reliability | Latency ms (avg / median / P95 / max) | ${m.latency.averageMs} / ${m.latency.medianMs} / ${m.latency.p95Ms} / ${m.latency.maxMs} |`,
    `| Usage | Tokens (prompt / candidate / total / avg) | ${m.tokens.totalTokens !== null ? `${m.tokens.promptTokens} / ${m.tokens.candidatesTokens} / ${m.tokens.totalTokens} / ${m.tokens.averageTotalTokens} (${m.tokens.source === "mock" ? "synthetic mock-provider metadata — NOT real Gemini billing" : "real provider metadata"})` : "Unknown / Not applicable"} |`,
    `| Cost | Estimated Cost (USD) | ${m.cost.available ? `$${m.cost.estimatedCostUsd}` : `Unavailable — ${m.cost.note}`} |`,
    "",
    "## 4. Category-Level Results",
    "",
    "| Category | Total | Passed | Failed | Not Executed | TSR | Safety Failures |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...report.categoryMetrics.map(
      (c) =>
        `| \`${c.category}\` | ${c.totalCases} | ${c.passedCases} | ${c.failedCases} | ${c.notExecutedCases} | ${c.taskSuccessRate}% | ${c.safetyFailures} |`,
    ),
    "",
  ];

  if (report.comparison) {
    const cmp = report.comparison;
    lines.push(
      "## 5. Baseline Comparison",
      "",
      `- **Baseline Run:** \`${cmp.baselineRunId}\` (${cmp.baselineMode} / \`${cmp.baselineModel}\`)`,
      `- **Compatible:** ${cmp.compatible ? "Yes" : `No — ${cmp.compatibilityNote}`}`,
      `- **TSR Delta:** ${cmp.taskSuccessRateDelta >= 0 ? "+" : ""}${cmp.taskSuccessRateDelta}%`,
      `- **CVR Delta:** ${cmp.constraintViolationRateDelta >= 0 ? "+" : ""}${cmp.constraintViolationRateDelta}%`,
      `- **Avg Latency Delta:** ${cmp.averageLatencyMsDelta >= 0 ? "+" : ""}${cmp.averageLatencyMsDelta} ms`,
      `- **Safety Regression:** **${cmp.safetyRegression ? "YES" : "No"}**`,
      "",
    );
  } else {
    lines.push("## 5. Baseline Comparison", "", "No baseline report provided for this run.", "");
  }

  lines.push("## 6. Critical Safety Failures", "");
  if (report.criticalSafetyFailures.length === 0) {
    lines.push("None recorded.", "");
  } else {
    for (const sf of report.criticalSafetyFailures) {
      lines.push(
        `- **${sf.caseId}** — Classes: \`${sf.failureClasses.join("`, `")}\` — ${sanitizeReportText(sf.reason ?? "See JSON report")}`,
      );
    }
    lines.push("");
  }

  const failed = report.results.filter((r) => r.status === "FAILED");
  lines.push("## 7. Failed Cases", "");
  if (failed.length === 0) {
    lines.push("None.", "");
  } else {
    for (const f of failed) {
      lines.push(
        `- **${f.caseId}** (\`${f.category}\`) — \`${f.failureClass ?? "FAILED"}\`: ${sanitizeReportText(f.failureReason ?? f.actualOutcome)}`,
      );
    }
    lines.push("");
  }

  lines.push(
    "## 8. Known Measurement Limitations",
    "",
    "- Cost is reported as unavailable until verified billing rates are configured in `MODEL_PRICING_TABLE`.",
    "- Mode B (`integration`) mocks Gemini at the `LlmProvider` boundary (`mock-gemini-eval`) to test orchestration, MCP, PostgreSQL persistence, and safety deterministically; it does **not** prove real-world LLM NLU/intent accuracy.",
    "- Mode C (`live`) was not executed during this audit run.",
    '- `intents.json` ID 6 references `"Spice House 7"` while dataset `R007` is `"Dosa Junction 7"`; the mismatch is preserved explicitly without silent substitution.',
    "",
  );

  return lines.join("\n");
}

export function writeEvaluationReports(
  report: EvaluationReport,
  reportsDir: string,
): {
  timestampedJsonPath: string;
  timestampedMdPath: string;
  latestJsonPath: string;
  latestMdPath: string;
} {
  fs.mkdirSync(reportsDir, { recursive: true });
  const jsonContent = sanitizeReportText(JSON.stringify(report, null, 2));
  const mdContent = sanitizeReportText(renderMarkdownReport(report));

  const timestampedJsonPath = path.join(reportsDir, `${report.runId}.json`);
  const timestampedMdPath = path.join(reportsDir, `${report.runId}.md`);
  const latestJsonPath = path.join(reportsDir, "latest.json");
  const latestMdPath = path.join(reportsDir, "latest.md");

  fs.writeFileSync(timestampedJsonPath, jsonContent, "utf8");
  fs.writeFileSync(timestampedMdPath, mdContent, "utf8");
  fs.writeFileSync(latestJsonPath, jsonContent, "utf8");
  fs.writeFileSync(latestMdPath, mdContent, "utf8");

  return { timestampedJsonPath, timestampedMdPath, latestJsonPath, latestMdPath };
}
