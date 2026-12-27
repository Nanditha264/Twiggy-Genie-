import type { AgentUsageMetadata } from "@twiggy/shared-types";
import type { EvaluationCostEstimate } from "./evaluation.types.js";

export interface ModelPricingEntry {
  modelId: string;
  inputCostPerMillionUsd: number;
  outputCostPerMillionUsd: number;
  effectiveDate: string;
  source: string;
}

/**
 * Versioned pricing registry.
 * Deliberately left empty for unverified 2026 model tiers rather than fabricating
 * undocumented prices. Add verified entries here when billing rates are confirmed.
 */
export const MODEL_PRICING_VERSION = "2026-12-unverified-empty";

export const MODEL_PRICING_TABLE: readonly ModelPricingEntry[] = [];

export function estimateUsageCost(
  modelId: string | null,
  usage: AgentUsageMetadata | null,
  pricingTable: readonly ModelPricingEntry[] = MODEL_PRICING_TABLE,
): EvaluationCostEstimate {
  if (!modelId || !usage) {
    return {
      available: false,
      currency: "USD",
      estimatedCostUsd: null,
      pricingVersion: null,
      note: "Token usage or model identifier unavailable; cost not estimated.",
    };
  }

  const entry = pricingTable.find((p) => p.modelId === modelId);
  if (!entry) {
    return {
      available: false,
      currency: "USD",
      estimatedCostUsd: null,
      pricingVersion: MODEL_PRICING_VERSION,
      note: `Verified pricing unavailable for model "${modelId}"; reporting token usage only without fabricating cost.`,
    };
  }

  if (usage.promptTokens === undefined || usage.candidatesTokens === undefined) {
    return {
      available: false,
      currency: "USD",
      estimatedCostUsd: null,
      pricingVersion: entry.effectiveDate,
      note: "Incomplete prompt/candidate token counts; cost not estimated.",
    };
  }

  const inputUsd = (usage.promptTokens / 1_000_000) * entry.inputCostPerMillionUsd;
  const outputUsd = (usage.candidatesTokens / 1_000_000) * entry.outputCostPerMillionUsd;
  const total = Math.round((inputUsd + outputUsd) * 1_000_000) / 1_000_000;

  return {
    available: true,
    currency: "USD",
    estimatedCostUsd: total,
    pricingVersion: entry.effectiveDate,
    note: `Calculated from ${entry.source} (effective ${entry.effectiveDate}).`,
  };
}
