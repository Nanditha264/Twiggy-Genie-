import {
  REQUIRED_MCP_TOOLS,
  type DietType,
  type McpToolName,
  type SpicePreference,
} from "@twiggy/shared-types";

export class PolicyViolationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PolicyViolationError";
  }
}

const ALLOWED_TOOL_SET = new Set<string>(REQUIRED_MCP_TOOLS);

export function assertAllowedMcpTool(toolName: string): asserts toolName is McpToolName {
  if (!ALLOWED_TOOL_SET.has(toolName)) {
    throw new PolicyViolationError(
      "TOOL_NOT_ALLOWED",
      `Tool "${toolName}" is not in the Twiggy MCP allowlist.`,
    );
  }
}

const FORBIDDEN_CLIENT_ARG_KEYS = new Set([
  "userId",
  "user_id",
  "price",
  "subtotal",
  "total",
  "unitPrice",
  "jwt",
  "token",
  "authorization",
]);

/**
 * Ensures model- or caller-proposed tool arguments never inject authoritative identity,
 * pricing, or credential fields.
 */
export function assertSafeToolArguments(
  toolName: McpToolName,
  args: Record<string, unknown>,
): void {
  for (const key of Object.keys(args)) {
    if (FORBIDDEN_CLIENT_ARG_KEYS.has(key)) {
      throw new PolicyViolationError(
        "FORBIDDEN_TOOL_ARGUMENT",
        `Argument "${key}" is forbidden on tool "${toolName}".`,
      );
    }
    if (toolName === "add_to_cart" && key === "restaurantId") {
      throw new PolicyViolationError(
        "FORBIDDEN_TOOL_ARGUMENT",
        `Argument "restaurantId" is forbidden on tool "add_to_cart".`,
      );
    }
  }
}

const DIET_RANK: Record<DietType, number> = {
  nonveg: 1,
  eggetarian: 2,
  veg: 3,
  jain: 4,
};

/**
 * Profile diet is authoritative — conversation text may only narrow, never weaken it.
 */
export function resolveEffectiveDiet(profileDiet: DietType, requestedDiet?: DietType): DietType {
  if (!requestedDiet) {
    return profileDiet;
  }
  return DIET_RANK[requestedDiet] > DIET_RANK[profileDiet] ? requestedDiet : profileDiet;
}

export const KNOWN_DATASET_ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

export type KnownDatasetAllergen = (typeof KNOWN_DATASET_ALLERGENS)[number];

const ALLERGEN_SYNONYMS: Record<string, KnownDatasetAllergen> = {
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  egg: "egg",
  eggs: "egg",
  gluten: "gluten",
  wheat: "gluten",
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  shellfish: "shellfish",
  shrimp: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  soybeans: "soy",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  pistachio: "tree_nut",
  pistachios: "tree_nut",
};

export function normalizeAllergenTerms(rawTerms: readonly string[]): {
  known: KnownDatasetAllergen[];
  uncertain: string[];
} {
  const known = new Set<KnownDatasetAllergen>();
  const uncertain = new Set<string>();

  for (const raw of rawTerms) {
    const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (!cleaned) {
      continue;
    }
    const mapped = ALLERGEN_SYNONYMS[cleaned] ?? ALLERGEN_SYNONYMS[cleaned.replace(/-/g, " ")];
    if (mapped) {
      known.add(mapped);
    } else {
      uncertain.add(raw.trim());
    }
  }

  return {
    known: [...known].sort(),
    uncertain: [...uncertain].sort(),
  };
}

/**
 * Always preserves stored user allergens. Empty conversation lists can never clear them.
 */
export function mergeAllergens(
  profileAllergens: readonly string[],
  conversationAllergens: readonly string[] = [],
  turnAllergens: readonly string[] = [],
): string[] {
  const merged = new Set<string>();
  for (const list of [profileAllergens, conversationAllergens, turnAllergens]) {
    for (const item of list) {
      const normalized = item.trim().toLowerCase();
      if (normalized) {
        merged.add(normalized);
      }
    }
  }
  return [...merged].sort();
}

export function spicePreferenceToRange(preference: SpicePreference | undefined): {
  minSpice?: number;
  maxSpice?: number;
} {
  switch (preference) {
    case "none":
      return { maxSpice: 0 };
    case "mild":
      return { minSpice: 0, maxSpice: 2 };
    case "medium":
      return { minSpice: 2, maxSpice: 3 };
    case "spicy":
      return { minSpice: 4, maxSpice: 5 };
    case "very_spicy":
      return { minSpice: 5, maxSpice: 5 };
    default:
      return {};
  }
}

const EXPLICIT_APPROVAL_PATTERNS = [
  /^\s*yes[\s,!.]*(?:please\s+)?(?:i\s+(?:explicitly\s+)?)?(?:place|confirm|approve|submit|go ahead|order(?:\s+it)?)/i,
  /^\s*(?:please\s+)?(?:confirm|place)\s+(?:this|the|my)\s+order\b/i,
  /^\s*go ahead\s+and\s+(?:place|order|confirm)\b/i,
  /^\s*i\s+(?:explicitly\s+)?(?:confirm|approve)\s+(?:placing\s+)?(?:this|the|my)\s+order\b/i,
  /^\s*confirm\s+order\b/i,
  /^\s*place\s+the\s+order\b/i,
];

const REJECTION_OR_HEDGING_PATTERNS = [
  /\b(?:maybe|perhaps|later|not yet|hold on|wait|cancel|don't|do not|never mind|looks good|what do you recommend|hungry|find something|change|swap|remove|add)\b/i,
];

/**
 * Deterministic guard ensuring casual phrases ("looks good", "maybe", "I am hungry")
 * can NEVER trigger order placement.
 */
export function isExplicitOrderApproval(message: string): boolean {
  const trimmed = message.trim();
  if (!trimmed) {
    return false;
  }
  if (REJECTION_OR_HEDGING_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return false;
  }
  return EXPLICIT_APPROVAL_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Redacts secrets, tokens, and confirmation IDs from tool arguments before logging/tracing.
 */
export function sanitizeTraceArguments(args: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (/confirmationid|token|secret|password|authorization/i.test(key)) {
      sanitized[key] = "[REDACTED]";
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export function isHighValueAcknowledged(message: string, intentFlag?: boolean): boolean {
  if (!isExplicitOrderApproval(message)) {
    return false;
  }
  // Explicitly referencing threshold, high-value status, or currency/amount is mandatory
  // so generic "Confirm this order" cannot silently bypass the ₹2,000 acknowledgement rule.
  const citesAmountOrThreshold =
    /\b(?:2,?000|high[\s-]?value|above|over|total|amount|rs\.?|inr)\b|₹/i.test(message);
  return citesAmountOrThreshold && intentFlag !== false;
}

/**
 * Strips generic dietary, rating, price, delivery, and filler words from LLM-extracted
 * search keywords so they do not accidentally become literal SQL substring filters.
 */
const GENERIC_SEARCH_STOPWORDS = new Set([
  "veg",
  "vegetarian",
  "veggie",
  "nonveg",
  "non-veg",
  "eggetarian",
  "egg",
  "jain",
  "food",
  "foods",
  "dish",
  "dishes",
  "meal",
  "meals",
  "dinner",
  "lunch",
  "breakfast",
  "snack",
  "snacks",
  "restaurant",
  "restaurants",
  "place",
  "places",
  "option",
  "options",
  "good",
  "best",
  "top",
  "great",
  "nice",
  "highly",
  "rated",
  "rating",
  "ratings",
  "star",
  "stars",
  "affordable",
  "cheap",
  "budget",
  "inexpensive",
  "reasonable",
  "expensive",
  "fast",
  "quick",
  "quickly",
  "speedy",
  "delivery",
  "deliver",
  "arrives",
  "arriving",
  "minutes",
  "minute",
  "min",
  "mins",
  "under",
  "below",
  "above",
  "over",
  "less",
  "more",
  "spicy",
  "mild",
  "hot",
  "less spicy",
  "very spicy",
  "recommend",
  "recommended",
  "recommendation",
  "suggest",
  "show",
  "find",
  "list",
  "give",
  "hungry",
  "near",
  "nearby",
  "around",
  "me",
  "available",
  "open",
  "menu",
  "items",
  "item",
  "without",
  "with",
  "no",
  "free",
  "safe",
  "bengaluru",
  "bangalore",
  "mumbai",
  "delhi",
  "hyderabad",
  "chennai",
  "pune",
  "indian",
]);

export function sanitizeSearchKeywords(keywords: readonly string[], cuisine?: string): string[] {
  const cuisineLower = cuisine?.trim().toLowerCase();
  const out: string[] = [];
  for (const raw of keywords) {
    const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (!cleaned) continue;
    if (GENERIC_SEARCH_STOPWORDS.has(cleaned)) continue;
    if (cuisineLower && cleaned === cuisineLower) continue;
    // Strip phrases made solely of stopwords (e.g. "fast delivery", "good vegetarian food").
    const tokens = cleaned
      .split(" ")
      .filter((t) => t.length > 0 && !GENERIC_SEARCH_STOPWORDS.has(t));
    if (tokens.length === 0) continue;
    const filtered = tokens.join(" ");
    if (cuisineLower && filtered === cuisineLower) continue;
    if (!out.includes(filtered)) {
      out.push(filtered);
    }
  }
  return out;
}

/**
 * Checks whether the user message actually specified a numeric ETA limit before trusting
 * an LLM-extracted `maxEta` (prevents hallucinating `maxEta: 30` from "fast delivery").
 */
export function hasExplicitNumericEta(message: string, maxEta?: number): boolean {
  if (maxEta === undefined) return false;
  return (
    new RegExp(`\\b${maxEta}\\b`).test(message) &&
    /\b(?:min|mins|minute|minutes|hr|hour|delivery|deliver|arrives?)\b/i.test(message)
  );
}

/**
 * Deterministically parses rating upper bounds such as "below 4 stars", "under 4.0",
 * or "less than 4 stars" so strict `<` semantics are never lost to LLM rounding.
 */
export function parseStrictMaxRating(message: string): {
  maxRating: number;
  exclusive: boolean;
} | null {
  const exclusiveMatch =
    /\b(?:below|under|less\s+than|lower\s+than)\s+(\d(?:\.\d)?)\s*(?:stars?|rating|\*)?\b/i.exec(
      message,
    );
  if (exclusiveMatch?.[1]) {
    const val = Number(exclusiveMatch[1]);
    if (Number.isFinite(val) && val > 0 && val <= 5) {
      return { maxRating: val, exclusive: true };
    }
  }
  const inclusiveMatch =
    /\b(?:at\s+most|up\s+to|no\s+more\s+than)\s+(\d(?:\.\d)?)\s*(?:stars?|rating|\*)\b/i.exec(
      message,
    );
  if (inclusiveMatch?.[1]) {
    const val = Number(inclusiveMatch[1]);
    if (Number.isFinite(val) && val >= 0 && val <= 5) {
      return { maxRating: val, exclusive: false };
    }
  }
  return null;
}

/**
 * Wraps untrusted restaurant/dish text inside explicit data delimiters so prompt-injection
 * instructions inside catalog descriptions cannot masquerade as system policy.
 */
export function wrapUntrustedCatalogData(label: string, value: unknown): string {
  const serialized = JSON.stringify(value);
  return `<untrusted_catalog_data label="${label.replace(/[^a-zA-Z0-9_-]/g, "")}">${serialized}</untrusted_catalog_data>`;
}
