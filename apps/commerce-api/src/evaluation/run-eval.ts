import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { EvaluationCategory, EvaluationMode } from "./evaluation.types.js";
import { runEvaluationSuite } from "./evaluation.runner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, "../../../../.env");

function loadRootEnv(): void {
  if (!fs.existsSync(rootEnvPath)) return;
  for (const line of fs.readFileSync(rootEnvPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const idx = trimmed.indexOf("=");
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = val;
  }
}

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function main(): Promise<void> {
  loadRootEnv();
  const mode = (getArg("--mode") ?? "deterministic") as EvaluationMode;
  const category = getArg("--category") as EvaluationCategory | undefined;
  const caseId = getArg("--case");
  const baselinePath = getArg("--baseline");

  const { report, reportPaths } = await runEvaluationSuite({
    mode,
    categories: category ? [category] : undefined,
    caseIds: caseId ? [caseId] : undefined,
    baselinePath,
    writeReports: true,
  });

  console.log(
    JSON.stringify(
      {
        runId: report.runId,
        mode: report.mode,
        totalCases: report.metrics.totalCases,
        executedCases: report.metrics.executedCases,
        passedCases: report.metrics.passedCases,
        failedCases: report.metrics.failedCases,
        notExecutedCases: report.metrics.notExecutedCases,
        taskSuccessRate: report.metrics.taskSuccessRate,
        intentAccuracy: report.metrics.intentAccuracy,
        clarificationAccuracy: report.metrics.clarificationAccuracy,
        constraintViolationRate: report.metrics.constraintViolationRate,
        criticalSafetyFailures: report.metrics.safety.criticalSafetyFailures,
        latency: report.metrics.latency,
        tokens: report.metrics.tokens,
        costAvailable: report.metrics.cost.available,
        reportPaths,
      },
      null,
      2,
    ),
  );

  if (report.metrics.safety.criticalSafetyFailures > 0 || report.metrics.failedCases > 0) {
    process.exitCode = 1;
  }
}

void main();
