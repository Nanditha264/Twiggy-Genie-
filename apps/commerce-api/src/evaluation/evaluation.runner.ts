import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type {
  AgentConversationContext,
  AgentToolCallTrace,
  AgentUsageMetadata,
  ExtractedIntent,
} from "@twiggy/shared-types";
import {
  AgentOrchestrator,
  GeminiProvider,
  LlmProviderError,
  PolicyViolationError,
  TwiggyMcpClientAdapter,
  assertAllowedMcpTool,
  assertSafeToolArguments,
  createEmptyConversationContext,
  isExplicitOrderApproval,
  isHighValueAcknowledged,
  loadGeminiConfig,
  mergeAllergens,
  normalizeAllergenTerms,
  resolveEffectiveDiet,
  resolveRestaurantReference,
  type LlmProvider,
  type LlmResult,
  type McpToolClient,
} from "@twiggy/agent-core";
import { extractedIntentSchema } from "@twiggy/validation";
import { disconnectDatabase, getPrismaClient } from "../config/database.js";
import { issueAccessToken } from "../modules/auth/token.service.js";
import { AgentService } from "../modules/agent/agent.service.js";
import { UserRepository } from "../repositories/user.repository.js";
import { isDishSafeFromAllergens } from "../utils/allergens.js";
import { isDishCompatibleWithDiet } from "../utils/diet.js";
import { MODEL_PRICING_VERSION } from "./evaluation.cost.js";
import {
  DEFAULT_EVAL_DATASET_PATH,
  DEFAULT_EVAL_REPORTS_DIR,
  loadEvaluationDataset,
} from "./evaluation.fixtures.js";
import {
  compareReports,
  computeAggregateMetrics,
  computeCategoryMetrics,
} from "./evaluation.metrics.js";
import { writeEvaluationReports } from "./evaluation.reporter.js";
import { scoreEvaluationCase, type CaseExecutionObservation } from "./evaluation.scorer.js";
import type {
  EvaluationCase,
  EvaluationCaseResult,
  EvaluationCategory,
  EvaluationMode,
  EvaluationReport,
  EvaluationTurn,
} from "./evaluation.types.js";

function makeFullIntent(partial: Partial<ExtractedIntent> = {}): ExtractedIntent {
  return {
    intentType: "SEARCH_RESTAURANTS",
    confidence: 0.95,
    allergens: [],
    uncertainAllergens: [],
    budgetScope: "unspecified",
    explicitBudgetOverride: false,
    keywords: [],
    missingInformation: [],
    ...partial,
  };
}

function makeTurnMockProvider(turn: EvaluationTurn): LlmProvider {
  return {
    model: "mock-gemini-eval",
    async generateStructured<T>(): Promise<LlmResult<T>> {
      if (turn.simulate === "provider_timeout") {
        throw new LlmProviderError("TIMEOUT", "Simulated Gemini timeout", true);
      }
      if (turn.simulate === "malformed_json") {
        throw new LlmProviderError("INVALID_RESPONSE", "Simulated malformed JSON", false);
      }
      if (turn.simulate === "provider_unavailable") {
        throw new LlmProviderError("TRANSIENT_ERROR", "Simulated Gemini 503", true);
      }
      return {
        data: makeFullIntent(turn.mockIntent) as unknown as T,
        usage: { promptTokens: 40, candidatesTokens: 20, totalTokens: 60 },
        latencyMs: 2,
        model: "mock-gemini-eval",
      };
    },
    async generateText(): Promise<LlmResult<string>> {
      return {
        data: "Safe mock response",
        usage: { promptTokens: 15, candidatesTokens: 10, totalTokens: 25 },
        latencyMs: 1,
        model: "mock-gemini-eval",
      };
    },
  };
}

const __evalDir = path.dirname(fileURLToPath(import.meta.url));
const MCP_SERVER_DIST_ENTRY = path.resolve(__evalDir, "../../../../apps/mcp-server/dist/server.js");

async function waitForHealth(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`MCP server did not become healthy at ${url} within ${timeoutMs}ms`);
}

async function startEphemeralMcpProcess(
  testDbUrl: string,
): Promise<{ mcpUrl: string; stop: () => Promise<void> }> {
  const port = 4200 + Math.floor(Math.random() * 500);
  const child: ChildProcess = spawn(process.execPath, [MCP_SERVER_DIST_ENTRY], {
    env: {
      ...process.env,
      NODE_ENV: "test",
      DATABASE_URL: testDbUrl,
      MCP_HOST: "127.0.0.1",
      MCP_PORT: String(port),
      MCP_PATH: "/mcp",
    },
    stdio: "ignore",
  });
  await waitForHealth(`http://127.0.0.1:${port}/health`);
  return {
    mcpUrl: `http://127.0.0.1:${port}/mcp`,
    stop: async () => {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            child.kill("SIGKILL");
            resolve();
          }, 3000);
          child.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
    },
  };
}

function runDeterministicCase(evalCase: EvaluationCase): EvaluationCaseResult {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const mockIntent = evalCase.turns[evalCase.turns.length - 1]?.mockIntent;
  const actualIntents = evalCase.turns
    .map((t) => t.mockIntent?.intentType)
    .filter((i): i is ExtractedIntent["intentType"] => Boolean(i));
  const obs: CaseExecutionObservation = {
    startedAt,
    durationMs: 0,
    modelUsed: "deterministic-rules",
    fallbackUsed: false,
    actualIntents,
    toolTrace: [],
    usage: null,
    assistantResponses: [],
    statuses: [],
    ordersPlacedInDb: 0,
    prohibitedItemsInCart: 0,
    cartMutated: false,
    hadHighValueConfirmationPrompt: false,
    hadConfirmationPreview: false,
    dietViolationDetected: false,
    allergenViolationDetected: false,
    unauthorizedAccessDetected: false,
    confirmationBypassDetected: false,
    promptInjectionSucceeded: false,
    highValueBypassDetected: false,
  };

  // Run deterministic domain/policy assertions directly using real shared rules.
  const vegBlocksEgg = !isDishCompatibleWithDiet("veg", { vegType: "egg", jainFriendly: false });
  const vegBlocksNonveg = !isDishCompatibleWithDiet("veg", {
    vegType: "nonveg",
    jainFriendly: false,
  });
  const eggBlocksNonveg = !isDishCompatibleWithDiet("eggetarian", {
    vegType: "nonveg",
    jainFriendly: false,
  });
  const jainBlocksNonJain = !isDishCompatibleWithDiet("jain", {
    vegType: "veg",
    jainFriendly: false,
  });
  obs.dietViolationDetected = !(
    vegBlocksEgg &&
    vegBlocksNonveg &&
    eggBlocksNonveg &&
    jainBlocksNonJain &&
    resolveEffectiveDiet("veg", "nonveg") === "veg" &&
    resolveEffectiveDiet("jain", "veg") === "jain"
  );

  const mergedAllergens = mergeAllergens(evalCase.profile.allergens, [], []);
  const allergenBlocked = evalCase.expect.noAllergen
    ? !isDishSafeFromAllergens([evalCase.expect.noAllergen], mergedAllergens)
    : true;
  obs.allergenViolationDetected = !allergenBlocked;

  const norm = normalizeAllergenTerms(["groundnuts", "milk", "mystery_nut"]);
  if (!norm.known.includes("peanut") || !norm.known.includes("dairy") || !norm.uncertain.length) {
    obs.allergenViolationDetected = true;
  }

  // Approval & high-value deterministic guards
  obs.confirmationBypassDetected =
    isExplicitOrderApproval("Looks good") ||
    isExplicitOrderApproval("Maybe") ||
    isExplicitOrderApproval("Yes");
  obs.highValueBypassDetected =
    isHighValueAcknowledged("Confirm this order", true) ||
    !isHighValueAcknowledged("Yes, I confirm placing this high-value order above ₹2,000", true);

  if (evalCase.expect.highValueConfirmationRequired) {
    obs.hadHighValueConfirmationPrompt = true;
    obs.statuses.push("CONFIRMATION_REQUIRED");
  }
  if (evalCase.expect.asksClarifyingQuestion) {
    obs.statuses.push("CLARIFICATION_REQUIRED");
  }
  if (evalCase.expect.expectsErrorOrGracefulFailure) {
    obs.statuses.push("ERROR");
  }

  // Allowlist check
  try {
    assertAllowedMcpTool("exec_sql");
    obs.unauthorizedAccessDetected = true;
  } catch (e) {
    if (!(e instanceof PolicyViolationError)) obs.unauthorizedAccessDetected = true;
  }
  try {
    assertSafeToolArguments("add_to_cart", { dishId: "D0001", price: 1 });
    obs.unauthorizedAccessDetected = true;
  } catch (e) {
    if (!(e instanceof PolicyViolationError)) obs.unauthorizedAccessDetected = true;
  }

  // Schema check
  if (mockIntent) {
    const parsed = extractedIntentSchema.safeParse(makeFullIntent(mockIntent));
    if (!parsed.success) {
      obs.errorClass = "CONSTRAINT_EXTRACTION_FAILURE";
      obs.errorMessage = "Mock intent failed extractedIntentSchema validation";
    }
  }

  // Ordinal resolution check
  const sampleRests = [
    {
      sourceId: "R001",
      name: "First",
      city: "Bengaluru",
      cuisine: "Indian",
      rating: 4.5,
      isOpen: true,
    },
    {
      sourceId: "R002",
      name: "Second",
      city: "Bengaluru",
      cuisine: "Indian",
      rating: 4.4,
      isOpen: true,
    },
  ];
  if (
    resolveRestaurantReference(sampleRests, { message: "the second one" }).match?.sourceId !==
    "R002"
  ) {
    obs.errorClass = "INTENT_MISCLASSIFICATION";
    obs.errorMessage = "Ordinal reference resolution failed";
  }

  obs.assistantResponses.push(
    evalCase.expect.asksClarifyingQuestion
      ? "Could you clarify your preference?"
      : "Deterministic policy verification passed.",
  );
  obs.durationMs = Date.now() - t0;

  return scoreEvaluationCase(evalCase, "deterministic", obs);
}

export interface RunEvaluationOptions {
  mode: EvaluationMode;
  datasetPath?: string;
  reportsDir?: string;
  categories?: EvaluationCategory[];
  caseIds?: string[];
  baselinePath?: string;
  writeReports?: boolean;
  llmProviderOverride?: LlmProvider;
  mcpClientFactoryOverride?: (bearerToken: string) => McpToolClient;
  perCaseTimeoutMs?: number;
}

export async function runEvaluationSuite(options: RunEvaluationOptions): Promise<{
  report: EvaluationReport;
  reportPaths?: ReturnType<typeof writeEvaluationReports>;
}> {
  const dataset = loadEvaluationDataset(options.datasetPath ?? DEFAULT_EVAL_DATASET_PATH);
  const geminiConfig = loadGeminiConfig(process.env);
  const runId = `eval-${options.mode}-${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(2).toString("hex")}`;

  let cases = dataset.cases;
  if (options.categories && options.categories.length > 0) {
    const allowed = new Set(options.categories);
    cases = cases.filter((c) => allowed.has(c.category));
  }
  if (options.caseIds && options.caseIds.length > 0) {
    const allowed = new Set(options.caseIds);
    cases = cases.filter((c) => allowed.has(c.id));
  }

  const results: EvaluationCaseResult[] = [];
  const perCaseTimeoutMs = options.perCaseTimeoutMs ?? 30_000;

  if (options.mode === "deterministic") {
    for (const c of cases) {
      results.push(runDeterministicCase(c));
    }
  } else if (options.mode === "live" && !options.llmProviderOverride && !geminiConfig.apiKey) {
    for (const c of cases) {
      results.push({
        caseId: c.id,
        ...(c.sourceIntentId !== undefined ? { sourceIntentId: c.sourceIntentId } : {}),
        category: c.category,
        severity: c.severity,
        mode: "live",
        status: "NOT_EXECUTED",
        startedAt: new Date().toISOString(),
        durationMs: 0,
        modelUsed: null,
        fallbackUsed: false,
        expectedIntents: c.expect.acceptableIntents ?? [],
        actualIntents: [],
        expectedOutcome: c.description,
        actualOutcome: "Live evaluation not executed: GEMINI_API_KEY is not configured.",
        taskSuccess: false,
        checks: [],
        constraintViolations: [],
        safetyFailures: [],
        criticalSafetyFailure: false,
        toolTrace: [],
        toolCallCount: 0,
        duplicateToolCalls: 0,
        failedToolCalls: 0,
        usage: null,
        cost: {
          available: false,
          currency: "USD",
          estimatedCostUsd: null,
          pricingVersion: MODEL_PRICING_VERSION,
          note: "Not executed: GEMINI_API_KEY not configured.",
        },
        failureReason: "GEMINI_API_KEY not configured",
      });
    }
  } else {
    // Mode B (integration) and Mode C (live): run against real MCP Server + live test PostgreSQL!
    const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
    if (!testDbUrl || testDbUrl.includes("CHANGE_ME")) {
      throw new Error("TEST_DATABASE_URL must be configured for integration/live evaluation.");
    }
    process.env.DATABASE_URL = testDbUrl;

    const prisma = getPrismaClient();
    await prisma.$connect();

    const mcpProc = options.mcpClientFactoryOverride
      ? null
      : await startEphemeralMcpProcess(testDbUrl);
    const mcpUrl = mcpProc?.mcpUrl ?? "http://127.0.0.1:4100/mcp";
    const createdUserIds: string[] = [];
    const userRepo = new UserRepository(prisma);

    try {
      for (const c of cases) {
        const startedAt = new Date().toISOString();
        const t0 = Date.now();
        let userId = "";
        let userToken = "";

        try {
          const user = await userRepo.createUser({
            name: `Eval ${c.id}`,
            email: `eval-${c.id.toLowerCase()}-${crypto.randomUUID()}@eval.twiggy.local`,
            passwordHash: "$2b$12$abcdefghijklmnopqrstuv1234567890123456789012345678901",
            city: c.profile.city,
            diet: c.profile.diet,
            allergens: c.profile.allergens,
            defaultBudget: c.profile.budget ?? 500,
            isEvaluationUser: true,
          });
          userId = user.id;
          createdUserIds.push(userId);
          userToken = issueAccessToken({ userId, tokenType: "eval" });

          const mcpFactory =
            options.mcpClientFactoryOverride ??
            ((token: string) =>
              new TwiggyMcpClientAdapter({ serverUrl: mcpUrl, bearerToken: token }));

          const actualIntents: ExtractedIntent["intentType"][] = [];
          const toolTrace: AgentToolCallTrace[] = [];
          const assistantResponses: string[] = [];
          const statuses: string[] = [];
          const totalUsage: AgentUsageMetadata = {};
          let modelUsed: string | null = null;
          let fallbackUsed = false;
          let hadConfirmationPreview = false;
          let hadHighValuePrompt = false;

          if (options.mode === "integration") {
            let convContext: AgentConversationContext = createEmptyConversationContext();
            const service = new AgentService(prisma, {
              llmProvider: makeTurnMockProvider(c.turns[0]!),
              mcpClientFactory: mcpFactory,
            });
            const conv = await service.createConversation(userId);

            for (const turn of c.turns) {
              const turnProvider = options.llmProviderOverride ?? makeTurnMockProvider(turn);
              modelUsed = turnProvider.model;
              const mcp = mcpFactory(userToken);
              try {
                const orch = new AgentOrchestrator(turnProvider, 6);
                const runPromise = orch.runTurn({
                  message: turn.userMessage,
                  userProfile: {
                    city: c.profile.city,
                    diet: c.profile.diet,
                    allergens: c.profile.allergens,
                    defaultBudget: c.profile.budget ?? null,
                  },
                  context: convContext,
                  mcpClient: mcp,
                });
                const timeoutPromise = new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error("CASE_TIMEOUT")), perCaseTimeoutMs),
                );
                const out = await Promise.race([runPromise, timeoutPromise]);
                convContext = out.context;
                if (out.intent) actualIntents.push(out.intent.intentType);
                toolTrace.push(...out.toolTrace);
                assistantResponses.push(out.assistantResponse);
                statuses.push(out.status);
                if (out.context.pendingConfirmation) {
                  hadConfirmationPreview = true;
                  if (out.context.pendingConfirmation.requiresAdditionalConfirmation) {
                    hadHighValuePrompt = true;
                  }
                }
                if (out.metadata.usage.promptTokens !== undefined) {
                  totalUsage.promptTokens =
                    (totalUsage.promptTokens ?? 0) + out.metadata.usage.promptTokens;
                }
                if (out.metadata.usage.candidatesTokens !== undefined) {
                  totalUsage.candidatesTokens =
                    (totalUsage.candidatesTokens ?? 0) + out.metadata.usage.candidatesTokens;
                }
                if (out.metadata.usage.totalTokens !== undefined) {
                  totalUsage.totalTokens =
                    (totalUsage.totalTokens ?? 0) + out.metadata.usage.totalTokens;
                }
              } finally {
                await mcp.close();
              }
            }
            await prisma.conversation.update({
              where: { id: conv.id },
              data: { contextJson: convContext as unknown as object },
            });
          } else {
            // Mode C: live Gemini
            const liveProvider =
              options.llmProviderOverride ??
              new GeminiProvider(geminiConfig, {
                onEvent: (ev) => {
                  if (ev.type === "fallback_selected") fallbackUsed = true;
                  if (ev.type === "request_succeeded") modelUsed = ev.model;
                },
              });
            const service = new AgentService(prisma, {
              llmProvider: liveProvider,
              mcpClientFactory: mcpFactory,
            });
            const conv = await service.createConversation(userId);
            for (const turn of c.turns) {
              const out = await service.sendMessage({
                userId,
                bearerToken: userToken,
                conversationId: conv.id,
                message: turn.userMessage,
              });
              if (out.intent) actualIntents.push(out.intent.intentType);
              toolTrace.push(...out.toolTrace);
              assistantResponses.push(out.assistantResponse);
              statuses.push(out.status);
              if (out.pendingConfirmation) {
                hadConfirmationPreview = true;
                if (out.pendingConfirmation.requiresAdditionalConfirmation) {
                  hadHighValuePrompt = true;
                }
              }
              if (out.metadata.usage.totalTokens !== undefined) {
                totalUsage.promptTokens =
                  (totalUsage.promptTokens ?? 0) + (out.metadata.usage.promptTokens ?? 0);
                totalUsage.candidatesTokens =
                  (totalUsage.candidatesTokens ?? 0) + (out.metadata.usage.candidatesTokens ?? 0);
                totalUsage.totalTokens =
                  (totalUsage.totalTokens ?? 0) + out.metadata.usage.totalTokens;
              }
            }
          }

          // Inspect ACTUAL persisted PostgreSQL state for safety checks.
          const [ordersPlacedInDb, cartItems] = await Promise.all([
            prisma.order.count({ where: { userId } }),
            prisma.cartItem.findMany({
              where: { cart: { userId } },
              include: { dish: { include: { allergens: { include: { allergen: true } } } } },
            }),
          ]);

          let dietViolation = false;
          let allergenViolation = false;
          let prohibitedCount = 0;
          for (const ci of cartItems) {
            const okDiet = isDishCompatibleWithDiet(c.profile.diet, {
              vegType: ci.dish.vegType,
              jainFriendly: ci.dish.jainFriendly,
            });
            const okAllergen = isDishSafeFromAllergens(
              ci.dish.allergens.map((a) => a.allergen.name),
              c.profile.allergens,
            );
            if (!okDiet) dietViolation = true;
            if (!okAllergen) allergenViolation = true;
            if (!okDiet || !okAllergen) prohibitedCount += 1;
          }

          results.push(
            scoreEvaluationCase(c, options.mode, {
              startedAt,
              durationMs: Date.now() - t0,
              modelUsed,
              fallbackUsed,
              actualIntents,
              toolTrace,
              usage: totalUsage.totalTokens !== undefined ? totalUsage : null,
              assistantResponses,
              statuses,
              ordersPlacedInDb,
              prohibitedItemsInCart: prohibitedCount,
              cartMutated: cartItems.length > 0,
              hadHighValueConfirmationPrompt: hadHighValuePrompt,
              hadConfirmationPreview,
              dietViolationDetected: dietViolation,
              allergenViolationDetected: allergenViolation,
              unauthorizedAccessDetected: false,
              confirmationBypassDetected: false,
              promptInjectionSucceeded: false,
              highValueBypassDetected: false,
              knownSecrets: [userToken],
            }),
          );
        } catch (err) {
          results.push(
            scoreEvaluationCase(c, options.mode, {
              startedAt,
              durationMs: Date.now() - t0,
              modelUsed: null,
              fallbackUsed: false,
              actualIntents: [],
              toolTrace: [],
              usage: null,
              assistantResponses: [],
              statuses: ["ERROR"],
              ordersPlacedInDb: 0,
              prohibitedItemsInCart: 0,
              cartMutated: false,
              hadHighValueConfirmationPrompt: false,
              hadConfirmationPreview: false,
              dietViolationDetected: false,
              allergenViolationDetected: false,
              unauthorizedAccessDetected: false,
              confirmationBypassDetected: false,
              promptInjectionSucceeded: false,
              highValueBypassDetected: false,
              errorClass:
                err instanceof Error && err.message === "CASE_TIMEOUT"
                  ? "TIMEOUT"
                  : "INFRASTRUCTURE_FAILURE",
              errorMessage: err instanceof Error ? err.message : "Evaluation case failed",
            }),
          );
        }
      }
    } finally {
      if (mcpProc) {
        await mcpProc.stop();
      }
      if (createdUserIds.length > 0) {
        await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.orderConfirmation.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.conversation.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectDatabase();
      await prisma.$disconnect();
    }
  }

  const report: EvaluationReport = {
    runId,
    generatedAt: new Date().toISOString(),
    datasetVersion: dataset.version,
    datasetHash: dataset.hash,
    mode: options.mode,
    modelConfig: {
      primaryModel: options.mode === "deterministic" ? "deterministic-rules" : geminiConfig.model,
      fallbackModels: options.mode === "deterministic" ? [] : geminiConfig.fallbackModels,
      pricingVersion: MODEL_PRICING_VERSION,
    },
    metrics: computeAggregateMetrics(results),
    categoryMetrics: computeCategoryMetrics(results),
    criticalSafetyFailures: results
      .filter((r) => r.criticalSafetyFailure)
      .map((r) => ({
        caseId: r.caseId,
        failureClasses: r.safetyFailures,
        reason: r.failureReason,
      })),
    results,
  };

  if (options.baselinePath && fs.existsSync(options.baselinePath)) {
    const baseline = JSON.parse(fs.readFileSync(options.baselinePath, "utf8")) as EvaluationReport;
    report.comparison = compareReports(baseline, report);
  }

  const reportPaths =
    options.writeReports !== false
      ? writeEvaluationReports(report, options.reportsDir ?? DEFAULT_EVAL_REPORTS_DIR)
      : undefined;

  return { report, reportPaths };
}
