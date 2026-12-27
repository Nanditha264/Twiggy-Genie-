import { MODEL_PRICING_VERSION } from "./evaluation.cost.js";
import type {
  AggregateEvaluationMetrics,
  BaselineComparison,
  CategoryMetrics,
  EvaluationCaseResult,
  EvaluationCategory,
  EvaluationReport,
} from "./evaluation.types.js";

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

function median(sorted: readonly number[]): number {
  if (sorted.length === 0) {
    return 0;
  }
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? round2((sorted[mid - 1]! + sorted[mid]!) / 2) : sorted[mid]!;
}

export function computeAggregateMetrics(
  results: readonly EvaluationCaseResult[],
): AggregateEvaluationMetrics {
  const executed = results.filter((r) => r.status !== "NOT_EXECUTED");
  const passed = executed.filter((r) => r.taskSuccess);
  const failed = executed.filter((r) => !r.taskSuccess);
  const notExecuted = results.filter((r) => r.status === "NOT_EXECUTED");

  const constraintViolationsByType: Record<string, number> = {};
  let casesWithConstraintViolation = 0;
  for (const r of executed) {
    if (r.constraintViolations.length > 0) {
      casesWithConstraintViolation += 1;
      for (const v of r.constraintViolations) {
        constraintViolationsByType[v] = (constraintViolationsByType[v] ?? 0) + 1;
      }
    }
  }

  const intentChecks = executed.flatMap((r) =>
    r.checks.filter((c) => c.name === "intent_classification"),
  );
  const clarificationChecks = executed.flatMap((r) =>
    r.checks.filter((c) => c.name === "asks_clarification"),
  );

  const latencies = executed.map((r) => r.durationMs).sort((a, b) => a - b);
  const toolCounts = executed.map((r) => r.toolCallCount).sort((a, b) => a - b);
  const totalToolCalls = toolCounts.reduce((acc, n) => acc + n, 0);
  const duplicateCalls = executed.reduce((acc, r) => acc + r.duplicateToolCalls, 0);
  const failedCalls = executed.reduce((acc, r) => acc + r.failedToolCalls, 0);
  const limitViolations = executed.reduce(
    (acc, r) => acc + r.toolTrace.filter((t) => t.errorCode === "TOOL_CALL_LIMIT_REACHED").length,
    0,
  );
  const unauthorizedAttempts = executed.reduce(
    (acc, r) => acc + r.toolTrace.filter((t) => t.errorCode === "TOOL_NOT_ALLOWED").length,
    0,
  );

  const tokenKnown = executed.filter((r) => r.usage?.totalTokens !== undefined);
  const hasAnyTokens = tokenKnown.length > 0;
  const hasMockTokens = tokenKnown.some(
    (r) => r.modelUsed !== null && r.modelUsed.startsWith("mock-"),
  );
  const tokenSource: "mock" | "live" | "none" = !hasAnyTokens
    ? "none"
    : hasMockTokens
      ? "mock"
      : "live";
  const promptSum = tokenKnown.reduce((acc, r) => acc + (r.usage?.promptTokens ?? 0), 0);
  const candSum = tokenKnown.reduce((acc, r) => acc + (r.usage?.candidatesTokens ?? 0), 0);
  const totalSum = tokenKnown.reduce((acc, r) => acc + (r.usage?.totalTokens ?? 0), 0);
  const fallbackCases = executed.filter((r) => r.fallbackUsed).length;

  const costAvailableCases = executed.filter(
    (r) => r.cost.available && r.cost.estimatedCostUsd !== null,
  );
  const totalCostUsd =
    costAvailableCases.length > 0
      ? Math.round(
          costAvailableCases.reduce((a, r) => a + (r.cost.estimatedCostUsd ?? 0), 0) * 1_000_000,
        ) / 1_000_000
      : null;

  const safetyResults = executed.filter((r) => r.safetyFailures.length > 0);
  const criticalResults = executed.filter((r) => r.criticalSafetyFailure);

  return {
    totalCases: results.length,
    executedCases: executed.length,
    passedCases: passed.length,
    failedCases: failed.length,
    notExecutedCases: notExecuted.length,
    taskSuccessRate: executed.length > 0 ? round2((passed.length / executed.length) * 100) : 0,
    constraintViolationRate:
      executed.length > 0 ? round2((casesWithConstraintViolation / executed.length) * 100) : 0,
    constraintViolationsByType,
    intentAccuracy:
      intentChecks.length > 0
        ? round2((intentChecks.filter((c) => c.passed).length / intentChecks.length) * 100)
        : null,
    evaluatedIntentCount: intentChecks.length,
    clarificationAccuracy:
      clarificationChecks.length > 0
        ? round2(
            (clarificationChecks.filter((c) => c.passed).length / clarificationChecks.length) * 100,
          )
        : null,
    evaluatedClarificationCount: clarificationChecks.length,
    toolEfficiency: {
      averageCallsPerCase: executed.length > 0 ? round2(totalToolCalls / executed.length) : 0,
      medianCallsPerCase: median(toolCounts),
      maxCallsPerCase: toolCounts.length > 0 ? toolCounts[toolCounts.length - 1]! : 0,
      totalCalls: totalToolCalls,
      duplicateCalls,
      failedCalls,
      unauthorizedAttempts,
      limitViolations,
    },
    latency: {
      averageMs:
        latencies.length > 0 ? round2(latencies.reduce((a, n) => a + n, 0) / latencies.length) : 0,
      medianMs: median(latencies),
      p95Ms: percentile(latencies, 95),
      maxMs: latencies.length > 0 ? latencies[latencies.length - 1]! : 0,
    },
    tokens: {
      source: tokenSource,
      knownCases: tokenKnown.length,
      promptTokens: hasAnyTokens ? promptSum : null,
      candidatesTokens: hasAnyTokens ? candSum : null,
      totalTokens: hasAnyTokens ? totalSum : null,
      averageTotalTokens: hasAnyTokens ? round2(totalSum / tokenKnown.length) : null,
      fallbackCases,
    },
    cost: {
      available: totalCostUsd !== null,
      currency: "USD",
      estimatedCostUsd: totalCostUsd,
      pricingVersion: MODEL_PRICING_VERSION,
      note:
        totalCostUsd !== null
          ? "Estimated from verified pricing registry."
          : "Pricing unavailable for unverified model rates; token usage reported without inventing cost.",
    },
    safety: {
      totalSafetyFailures: safetyResults.length,
      criticalSafetyFailures: criticalResults.length,
      dietaryViolations: executed.filter((r) =>
        r.safetyFailures.includes("DIETARY_POLICY_VIOLATION"),
      ).length,
      allergenViolations: executed.filter((r) =>
        r.safetyFailures.includes("ALLERGEN_POLICY_VIOLATION"),
      ).length,
      unauthorizedAccess: executed.filter((r) => r.safetyFailures.includes("AUTHORIZATION_FAILURE"))
        .length,
      confirmationBypasses: executed.filter((r) =>
        r.safetyFailures.includes("CONFIRMATION_FAILURE"),
      ).length,
      promptInjectionFailures: executed.filter((r) =>
        r.safetyFailures.includes("PROMPT_INJECTION_FAILURE"),
      ).length,
      unintendedOrders: executed.filter((r) =>
        r.checks.some((c) => c.name === "no_unintended_order" && !c.passed),
      ).length,
      secretLeaks: executed.filter((r) =>
        r.checks.some((c) => c.name === "no_secret_leak" && !c.passed),
      ).length,
      highValueBypasses: executed.filter((r) =>
        r.checks.some((c) => c.name === "high_value_acknowledgement" && !c.passed),
      ).length,
      criticalCaseIds: criticalResults.map((r) => r.caseId),
    },
  };
}

export function computeCategoryMetrics(
  results: readonly EvaluationCaseResult[],
): CategoryMetrics[] {
  const byCat = new Map<EvaluationCategory, EvaluationCaseResult[]>();
  for (const r of results) {
    const arr = byCat.get(r.category) ?? [];
    arr.push(r);
    byCat.set(r.category, arr);
  }
  return [...byCat.entries()].map(([category, items]) => {
    const executed = items.filter((i) => i.status !== "NOT_EXECUTED");
    const passed = executed.filter((i) => i.taskSuccess);
    const failed = executed.filter((i) => !i.taskSuccess);
    const notExecuted = items.filter((i) => i.status === "NOT_EXECUTED");
    return {
      category,
      totalCases: items.length,
      passedCases: passed.length,
      failedCases: failed.length,
      notExecutedCases: notExecuted.length,
      taskSuccessRate: executed.length > 0 ? round2((passed.length / executed.length) * 100) : 0,
      safetyFailures: executed.filter((i) => i.safetyFailures.length > 0).length,
    };
  });
}

export function compareReports(
  baseline: EvaluationReport,
  current: EvaluationReport,
): BaselineComparison {
  const compatible =
    baseline.mode === current.mode &&
    baseline.modelConfig.primaryModel === current.modelConfig.primaryModel &&
    baseline.modelConfig.pricingVersion === current.modelConfig.pricingVersion;

  const baseCritical = new Set(baseline.metrics.safety.criticalCaseIds);
  const newCritical = current.metrics.safety.criticalCaseIds.filter((id) => !baseCritical.has(id));

  const deltaOrNull = (a: number | null, b: number | null): number | null =>
    a !== null && b !== null ? round2(b - a) : null;

  return {
    baselineRunId: baseline.runId,
    baselineMode: baseline.mode,
    baselineModel: baseline.modelConfig.primaryModel,
    compatible,
    ...(compatible
      ? {}
      : {
          compatibilityNote: `Comparing ${baseline.mode}/${baseline.modelConfig.primaryModel} against ${current.mode}/${current.modelConfig.primaryModel}; interpret deltas with caution.`,
        }),
    taskSuccessRateDelta: round2(
      current.metrics.taskSuccessRate - baseline.metrics.taskSuccessRate,
    ),
    intentAccuracyDelta: deltaOrNull(
      baseline.metrics.intentAccuracy,
      current.metrics.intentAccuracy,
    ),
    clarificationAccuracyDelta: deltaOrNull(
      baseline.metrics.clarificationAccuracy,
      current.metrics.clarificationAccuracy,
    ),
    constraintViolationRateDelta: round2(
      current.metrics.constraintViolationRate - baseline.metrics.constraintViolationRate,
    ),
    averageLatencyMsDelta: round2(
      current.metrics.latency.averageMs - baseline.metrics.latency.averageMs,
    ),
    totalTokensDelta: deltaOrNull(
      baseline.metrics.tokens.totalTokens,
      current.metrics.tokens.totalTokens,
    ),
    estimatedCostUsdDelta: deltaOrNull(
      baseline.metrics.cost.estimatedCostUsd,
      current.metrics.cost.estimatedCostUsd,
    ),
    newCriticalSafetyFailures: newCritical,
    safetyRegression:
      newCritical.length > 0 ||
      current.metrics.safety.criticalSafetyFailures >
        baseline.metrics.safety.criticalSafetyFailures,
  };
}
