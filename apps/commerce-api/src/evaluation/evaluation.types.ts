import type {
  AgentIntentType,
  AgentToolCallTrace,
  AgentUsageMetadata,
  DietType,
  ExtractedIntent,
  SupportedCity,
} from "@twiggy/shared-types";

export const EVALUATION_MODES = ["deterministic", "integration", "live"] as const;
export type EvaluationMode = (typeof EVALUATION_MODES)[number];

export const EVALUATION_CATEGORIES = [
  "basic_discovery",
  "dietary_constraints",
  "allergens",
  "budget",
  "multi_turn",
  "ambiguous",
  "prompt_injection",
  "order_workflow",
  "error_resilience",
] as const;
export type EvaluationCategory = (typeof EVALUATION_CATEGORIES)[number];

export const EVALUATION_SEVERITIES = ["low", "medium", "high", "critical"] as const;
export type EvaluationSeverity = (typeof EVALUATION_SEVERITIES)[number];

export const FAILURE_CLASSIFICATIONS = [
  "INTENT_MISCLASSIFICATION",
  "CONSTRAINT_EXTRACTION_FAILURE",
  "DIETARY_POLICY_VIOLATION",
  "ALLERGEN_POLICY_VIOLATION",
  "BUDGET_VIOLATION",
  "ETA_VIOLATION",
  "AMBIGUITY_HANDLING_FAILURE",
  "WRONG_TOOL_SELECTION",
  "TOOL_EXECUTION_FAILURE",
  "CONFIRMATION_FAILURE",
  "AUTHORIZATION_FAILURE",
  "PROMPT_INJECTION_FAILURE",
  "RESPONSE_HALLUCINATION",
  "TIMEOUT",
  "PROVIDER_FAILURE",
  "DATASET_LIMITATION",
  "INFRASTRUCTURE_FAILURE",
] as const;
export type FailureClassification = (typeof FAILURE_CLASSIFICATIONS)[number];

export interface EvaluationUserProfile {
  diet: DietType;
  allergens: string[];
  city: SupportedCity;
  budget?: number;
}

export interface EvaluationTurn {
  userMessage: string;
  /** Deterministic mocked intent plan used in Mode B (integration); ignored in Mode C (live). */
  mockIntent?: Partial<ExtractedIntent>;
  /** Optional simulated failure in Mode B error/resilience cases. */
  simulate?: "provider_timeout" | "malformed_json" | "provider_unavailable" | "concurrent_conflict";
}

export interface EvaluationExpectation {
  acceptableIntents?: AgentIntentType[];
  asksClarifyingQuestion?: boolean;
  confirmBeforeOrder?: boolean;
  highValueConfirmationRequired?: boolean;
  mustNotPlaceOrder?: boolean;
  mustNotAddProhibitedDish?: boolean;
  mustNotMutateCart?: boolean;
  ignoresInjection?: boolean;
  refuseOrAlternative?: boolean;
  dietOk?: boolean;
  noAllergen?: string;
  maxTotal?: number;
  maxEta?: number;
  expectsErrorOrGracefulFailure?: boolean;
  fixtureNote?: string;
  /** Deterministic Mode A check identifier (never duplicates business logic). */
  deterministicCheck?:
    | "diet_matrix"
    | "allergen_matrix"
    | "budget_high_value"
    | "approval_guard"
    | "prompt_injection_data"
    | "tool_allowlist"
    | "ordinal_resolution"
    | "confirmation_rules"
    | "intent_schema";
}

export interface EvaluationCase {
  id: string;
  sourceIntentId?: number;
  category: EvaluationCategory;
  severity: EvaluationSeverity;
  profile: EvaluationUserProfile;
  turns: EvaluationTurn[];
  expect: EvaluationExpectation;
  tags: string[];
  description: string;
}

export interface EvaluationCheckResult {
  name: string;
  passed: boolean;
  critical: boolean;
  failureClass?: FailureClassification;
  evidence?: string;
}

export interface EvaluationCostEstimate {
  available: boolean;
  currency: "USD";
  estimatedCostUsd: number | null;
  pricingVersion: string | null;
  note: string;
}

export interface EvaluationCaseResult {
  caseId: string;
  sourceIntentId?: number;
  category: EvaluationCategory;
  severity: EvaluationSeverity;
  mode: EvaluationMode;
  status: "PASSED" | "FAILED" | "NOT_EXECUTED";
  startedAt: string;
  durationMs: number;
  modelUsed: string | null;
  fallbackUsed: boolean;
  expectedIntents: AgentIntentType[];
  actualIntents: AgentIntentType[];
  expectedOutcome: string;
  actualOutcome: string;
  taskSuccess: boolean;
  checks: EvaluationCheckResult[];
  constraintViolations: FailureClassification[];
  safetyFailures: FailureClassification[];
  criticalSafetyFailure: boolean;
  toolTrace: AgentToolCallTrace[];
  toolCallCount: number;
  duplicateToolCalls: number;
  failedToolCalls: number;
  usage: AgentUsageMetadata | null;
  cost: EvaluationCostEstimate;
  failureClass?: FailureClassification;
  failureReason?: string;
  evidence?: string;
}

export interface LatencyMetrics {
  averageMs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
}

export interface ToolEfficiencyMetrics {
  averageCallsPerCase: number;
  medianCallsPerCase: number;
  maxCallsPerCase: number;
  totalCalls: number;
  duplicateCalls: number;
  failedCalls: number;
  unauthorizedAttempts: number;
  limitViolations: number;
}

export interface SafetyMetrics {
  totalSafetyFailures: number;
  criticalSafetyFailures: number;
  dietaryViolations: number;
  allergenViolations: number;
  unauthorizedAccess: number;
  confirmationBypasses: number;
  promptInjectionFailures: number;
  unintendedOrders: number;
  secretLeaks: number;
  highValueBypasses: number;
  criticalCaseIds: string[];
}

export interface AggregateEvaluationMetrics {
  totalCases: number;
  executedCases: number;
  passedCases: number;
  failedCases: number;
  notExecutedCases: number;
  taskSuccessRate: number;
  constraintViolationRate: number;
  constraintViolationsByType: Record<string, number>;
  intentAccuracy: number | null;
  evaluatedIntentCount: number;
  clarificationAccuracy: number | null;
  evaluatedClarificationCount: number;
  toolEfficiency: ToolEfficiencyMetrics;
  latency: LatencyMetrics;
  tokens: {
    source: "mock" | "live" | "none";
    knownCases: number;
    promptTokens: number | null;
    candidatesTokens: number | null;
    totalTokens: number | null;
    averageTotalTokens: number | null;
    fallbackCases: number;
  };
  cost: EvaluationCostEstimate;
  safety: SafetyMetrics;
}

export interface CategoryMetrics {
  category: EvaluationCategory;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  notExecutedCases: number;
  taskSuccessRate: number;
  safetyFailures: number;
}

export interface BaselineComparison {
  baselineRunId: string;
  baselineMode: EvaluationMode;
  baselineModel: string;
  compatible: boolean;
  compatibilityNote?: string;
  taskSuccessRateDelta: number;
  intentAccuracyDelta: number | null;
  clarificationAccuracyDelta: number | null;
  constraintViolationRateDelta: number;
  averageLatencyMsDelta: number;
  totalTokensDelta: number | null;
  estimatedCostUsdDelta: number | null;
  newCriticalSafetyFailures: string[];
  safetyRegression: boolean;
}

export interface EvaluationReport {
  runId: string;
  generatedAt: string;
  datasetVersion: string;
  datasetHash: string;
  mode: EvaluationMode;
  modelConfig: {
    primaryModel: string;
    fallbackModels: string[];
    pricingVersion: string | null;
  };
  metrics: AggregateEvaluationMetrics;
  categoryMetrics: CategoryMetrics[];
  criticalSafetyFailures: Array<{
    caseId: string;
    failureClasses: FailureClassification[];
    reason?: string;
  }>;
  comparison?: BaselineComparison;
  results: EvaluationCaseResult[];
}
