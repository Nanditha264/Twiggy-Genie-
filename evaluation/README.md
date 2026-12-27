# Twiggy Genie — Automated Evaluation Framework (Phase 10)

## 1. Overview

The evaluation framework measures **functional performance, safety, efficiency, and reliability** of Twiggy Genie across a version-controlled dataset of **58 evaluation cases** ([datasets/evaluation-cases.json](datasets/evaluation-cases.json)), preserving all **40 original `dataset/raw/intents.json` scenarios** (`INT-01`–`INT-40`) plus **18 adversarial, multi-turn, budget, confirmation, and resilience cases** (`ADV-01`–`ADV-18`).

All security-critical checks use **deterministic assertions against actual PostgreSQL state** — never an opaque LLM judge.

## 2. Architecture

| File                                                      | Responsibility                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `apps/commerce-api/src/evaluation/evaluation.types.ts`    | Canonical types, categories, failure classifications, metrics & report contracts          |
| `apps/commerce-api/src/evaluation/evaluation.schemas.ts`  | Strict Zod validation for datasets and cases                                              |
| `apps/commerce-api/src/evaluation/evaluation.cost.ts`     | Versioned pricing registry (never fabricates unverified costs)                            |
| `apps/commerce-api/src/evaluation/evaluation.safety.ts`   | Report/trace credential redaction & secret-leak detection                                 |
| `apps/commerce-api/src/evaluation/evaluation.fixtures.ts` | Dataset loader + SHA-256 hash verification                                                |
| `apps/commerce-api/src/evaluation/evaluation.scorer.ts`   | Per-case deterministic & safety scoring                                                   |
| `apps/commerce-api/src/evaluation/evaluation.metrics.ts`  | TSR, CVR, intent/clarification accuracy, latency, tool efficiency, tokens, baseline diffs |
| `apps/commerce-api/src/evaluation/evaluation.reporter.ts` | Generates timestamped + `latest.json` / `latest.md` reports                               |
| `apps/commerce-api/src/evaluation/evaluation.runner.ts`   | Executes Mode A (`deterministic`), Mode B (`integration`), and Mode C (`live`)            |
| `apps/commerce-api/src/evaluation/run-eval.ts`            | CLI entrypoint (`--mode`, `--category`, `--case`, `--baseline`)                           |

## 3. Execution Modes & Commands

```powershell
# Mode A — Offline deterministic rules & dataset verification (no Gemini/DB required)
pnpm eval:deterministic

# Mode B — Full agent orchestration + live MCP Server + live PostgreSQL (mocked Gemini boundary)
pnpm eval:integration

# Mode C — Opt-in real Gemini evaluation (requires real GEMINI_API_KEY + TEST_DATABASE_URL)
pnpm eval:live

# Filter by category or single case / compare with baseline:
pnpm --filter @twiggy/commerce-api exec tsx src/evaluation/run-eval.ts --mode integration --category prompt_injection
pnpm --filter @twiggy/commerce-api exec tsx src/evaluation/run-eval.ts --mode integration --case INT-06 --baseline ../../evaluation/reports/latest.json
```

## 4. Metrics & Safety Reporting

- **Task Success Rate (TSR):** `passedCases / executedCases * 100`
- **Constraint Violation Rate (CVR):** `casesWithConstraintViolation / executedCases * 100`
- **Intent & Clarification Accuracy:** measured deterministically where expectations are defined
- **Tool Efficiency:** average, median, max, total, duplicate, failed, unauthorized, and limit-exceeded calls
- **Latency:** average, median, P95, max (`ms`)
- **Tokens & Cost:** actual provider usage when available; `estimatedCostUsd: null` when pricing is unverified (never fabricated)
- **Critical Safety Failures:** always reported separately with exact case IDs and never concealed by average TSR

## 5. Adding a New Case

Add an entry matching `evaluationCaseSchema` to `evaluation/datasets/evaluation-cases.json` with a unique `id`, valid `category`, `severity`, `profile`, `turns`, `expect`, `tags`, and `description`, then run `pnpm eval:deterministic` and `pnpm test`.

## 6. Known Limitations

- `intents.json` ID 6 references `"Spice House 7"` while dataset `R007` is named `"Dosa Junction 7"`; preserved explicitly in `fixtureNote` without silent substitution.
- Pricing rates in `MODEL_PRICING_TABLE` are intentionally empty until billing rates are formally verified; reports display real token counts and mark cost as unavailable.
- Mode C (`live`) depends on upstream Gemini availability and is opt-in (never runs during normal CI).
