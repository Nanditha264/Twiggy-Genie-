import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Wrench,
} from "lucide-react";
import type {
  AgentConversationMessageView,
  AgentConversationPublicContext,
  AgentConversationSummary,
  AgentToolCallTrace,
  ChatStreamEvent,
} from "@twiggy/shared-types";
import { useAuth } from "../contexts/AuthContext";
import { useCart } from "../contexts/CartContext";
import { parseErrorMessage } from "../lib/api-client";
import { streamAgentMessage } from "../lib/sse-client";
import { agentApi, DIET_LABELS } from "../services/api";
import { CartPanel } from "../components/cart/CartPanel";
import { DishCard, formatInr, RestaurantCard } from "../components/discovery/RecommendationCards";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { Button, buttonClasses } from "../components/ui/Button";

const SUGGESTED_PROMPTS = [
  "Find spicy vegetarian food under ₹300.",
  "I want Jain-friendly dinner.",
  "Find something without peanuts.",
  "Show me highly rated restaurants near me.",
  "I want something quick that arrives in 30 minutes.",
];

const WELCOME_MESSAGE =
  "Hey! I'm Twiggy Genie. Tell me what you're craving, and I'll help you find something you'll love.";

interface LiveToolStep {
  callId: string;
  toolName: string;
  label: string;
  state: "running" | "completed" | "failed";
  summary?: string;
  durationMs?: number;
}

function ToolTraceAccordion({ trace }: { trace: AgentToolCallTrace[] }) {
  const [open, setOpen] = useState(false);
  const [expandedRow, setExpandedRow] = useState<number | null>(null);
  if (trace.length === 0) return null;

  return (
    <div className="mt-2 rounded-xl border border-stone-200/80 bg-stone-50/80 px-3 py-1.5 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-2 text-left font-medium text-ink-700 hover:text-ink-900"
      >
        <span className="inline-flex items-center gap-1.5">
          <Wrench className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
          {trace.length} MCP tool call{trace.length === 1 ? "" : "s"}
        </span>
        {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <ul className="mt-2 space-y-1.5 border-t border-stone-200/80 pt-2 text-[11px] text-ink-700">
          {trace.map((entry, idx) => {
            const isRowOpen = expandedRow === idx;
            const hasArgs = entry.arguments && Object.keys(entry.arguments).length > 0;
            return (
              <li
                key={`${entry.toolName}-${idx}`}
                className="rounded-lg border border-stone-200/70 bg-white px-2.5 py-1.5"
              >
                <button
                  type="button"
                  onClick={() => setExpandedRow((prev) => (prev === idx ? null : idx))}
                  aria-expanded={isRowOpen}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 text-left font-mono hover:text-ink-900"
                >
                  <span className="truncate">
                    {entry.toolName}{" "}
                    <span className={entry.success ? "text-emerald-700" : "text-red-700"}>
                      ({entry.success ? "ok" : (entry.errorCode ?? "err")})
                    </span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-ink-500">
                    {entry.durationMs}ms
                    {isRowOpen ? (
                      <ChevronUp className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3 w-3" aria-hidden="true" />
                    )}
                  </span>
                </button>
                {isRowOpen && (
                  <div className="mt-2 space-y-1.5 border-t border-stone-100 pt-2 text-[11px]">
                    {entry.summary && (
                      <p className="text-ink-700">
                        <span className="font-semibold text-ink-900">Result:</span> {entry.summary}
                      </p>
                    )}
                    <div>
                      <p className="font-semibold text-ink-900">Arguments (sanitized):</p>
                      <pre className="mt-0.5 max-h-40 overflow-x-auto overflow-y-auto rounded bg-stone-50 p-2 font-mono text-[10px] text-ink-700">
                        {hasArgs ? JSON.stringify(entry.arguments, null, 2) : "{}"}
                      </pre>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LiveToolProgress({ steps }: { steps: LiveToolStep[] }) {
  if (steps.length === 0) return null;
  return (
    <div
      aria-label="Live tool progress"
      className="max-w-[90%] rounded-2xl border border-stone-200/90 bg-stone-50 px-3.5 py-2.5 text-xs"
    >
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-500">
        Genie activity
      </p>
      <ul className="space-y-1.5">
        {steps.map((step) => (
          <li key={step.callId} className="flex items-start justify-between gap-2">
            <span className="flex items-start gap-1.5 text-ink-700">
              {step.state === "running" && (
                <Loader2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-brand-600"
                  aria-hidden="true"
                />
              )}
              {step.state === "completed" && (
                <CheckCircle2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600"
                  aria-hidden="true"
                />
              )}
              {step.state === "failed" && (
                <AlertCircle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600"
                  aria-hidden="true"
                />
              )}
              <span>
                <strong className="font-medium text-ink-900">{step.label}</strong>
                {step.summary ? ` — ${step.summary}` : step.state === "running" ? "..." : ""}
              </span>
            </span>
            {step.durationMs !== undefined && (
              <span className="shrink-0 text-[11px] text-ink-500">{step.durationMs}ms</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ChatPage() {
  const { user } = useAuth();
  const { addItem, refreshCart } = useCart();

  const [conversations, setConversations] = useState<AgentConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [context, setContext] = useState<AgentConversationPublicContext | null>(null);
  const [messages, setMessages] = useState<AgentConversationMessageView[]>([]);
  const [input, setInput] = useState("");
  const [bootstrapping, setBootstrapping] = useState(true);
  const [sending, setSending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [liveTools, setLiveTools] = useState<LiveToolStep[]>([]);
  const [lastFailedMessage, setLastFailedMessage] = useState<string | null>(null);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streamNotice, setStreamNotice] = useState<string | null>(null);
  const [cartNotice, setCartNotice] = useState<string | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const deltaBufferRef = useRef("");
  const rafIdRef = useRef<number | null>(null);

  const flushBufferedDeltas = useCallback(() => {
    rafIdRef.current = null;
    if (deltaBufferRef.current.length > 0) {
      const chunk = deltaBufferRef.current;
      deltaBufferRef.current = "";
      setStreamingText((prev) => prev + chunk);
    }
  }, []);

  const scheduleDeltaFlush = useCallback(
    (delta: string) => {
      deltaBufferRef.current += delta;
      if (rafIdRef.current === null) {
        if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
          rafIdRef.current = window.requestAnimationFrame(flushBufferedDeltas);
        } else {
          flushBufferedDeltas();
        }
      }
    },
    [flushBufferedDeltas],
  );

  const cancelRaf = useCallback(() => {
    if (rafIdRef.current !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    deltaBufferRef.current = "";
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      cancelRaf();
    };
  }, [cancelRaf]);

  const loadConversation = useCallback(async (conversationId: string) => {
    const [state, msgs] = await Promise.all([
      agentApi.getConversation(conversationId),
      agentApi.listMessages(conversationId),
    ]);
    setActiveId(state.id);
    setContext(state.context);
    setMessages(msgs);
  }, []);

  const createNewConversation = useCallback(async () => {
    abortControllerRef.current?.abort();
    setError(null);
    setStreamNotice(null);
    setLastFailedMessage(null);
    setStreamingText("");
    setLiveTools([]);
    const created = await agentApi.createConversation();
    setActiveId(created.id);
    setContext(created.context);
    setMessages([]);
    setConversations((prev) => [
      {
        id: created.id,
        status: created.status,
        activeRestaurantSourceId: created.activeRestaurantSourceId,
        activeOrderId: created.activeOrderId,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      },
      ...prev.filter((c) => c.id !== created.id),
    ]);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const list = await agentApi.listConversations();
        if (!mounted) return;
        setConversations(list);
        if (list.length > 0) {
          await loadConversation(list[0]!.id);
        } else {
          await createNewConversation();
        }
      } catch (err) {
        if (mounted) {
          setError(parseErrorMessage(err, "Unable to initialize your chat session."));
        }
      } finally {
        if (mounted) setBootstrapping(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [loadConversation, createNewConversation]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages.length, sending, streamingText, liveTools.length]);

  const stopGeneration = () => {
    if (!sending) return;
    abortControllerRef.current?.abort();
    cancelRaf();
    setSending(false);
    setStreamNotice("Generation stopped. Any already-completed backend actions remain saved.");
  };

  const sendText = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || !activeId || sending) return;

    setError(null);
    setStreamNotice(null);
    setCartNotice(null);
    setLastFailedMessage(null);
    setStreamingText("");
    setLiveTools([]);
    setSending(true);
    setInput("");

    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Optimistically display user message while keeping backend as source of truth.
    const tempId = `temp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: tempId,
        conversationId: activeId,
        role: "user",
        content: text,
        status: "COMPLETED",
        toolTrace: [],
        metadata: null,
        createdAt: new Date().toISOString(),
      },
    ]);

    let completedToolMutation = false;
    let streamErrored = false;
    let receivedCompleted = false;

    const handleStreamEvent = (event: ChatStreamEvent) => {
      switch (event.type) {
        case "tool.started":
          setLiveTools((prev) => [
            ...prev,
            {
              callId: event.payload.callId,
              toolName: event.payload.toolName,
              label: event.payload.label,
              state: "running",
            },
          ]);
          break;
        case "tool.completed":
          if (["add_to_cart", "place_order", "view_cart"].includes(event.payload.toolName)) {
            completedToolMutation = true;
          }
          setLiveTools((prev) =>
            prev.map((step) =>
              step.callId === event.payload.callId
                ? {
                    ...step,
                    state: "completed",
                    summary: event.payload.summary,
                    durationMs: event.payload.durationMs,
                  }
                : step,
            ),
          );
          break;
        case "tool.failed":
          setLiveTools((prev) =>
            prev.map((step) =>
              step.callId === event.payload.callId
                ? {
                    ...step,
                    state: "failed",
                    summary: event.payload.message,
                    durationMs: event.payload.durationMs,
                  }
                : step,
            ),
          );
          break;
        case "assistant.delta":
          scheduleDeltaFlush(event.payload.delta);
          break;
        case "assistant.completed": {
          receivedCompleted = true;
          cancelRaf();
          setStreamingText("");
          const mutated = event.payload.toolTrace.some((t) =>
            ["add_to_cart", "place_order", "view_cart"].includes(t.toolName),
          );
          if (mutated) {
            completedToolMutation = true;
          }
          break;
        }
        case "stream.error":
          streamErrored = true;
          cancelRaf();
          setError(event.payload.message);
          setLastFailedMessage(text);
          break;
        case "stream.cancelled":
          cancelRaf();
          setStreamNotice("Generation stopped.");
          break;
        default:
          break;
      }
    };

    try {
      await streamAgentMessage({
        conversationId: activeId,
        message: text,
        signal: controller.signal,
        onEvent: handleStreamEvent,
      });

      if (controller.signal.aborted) {
        await loadConversation(activeId).catch(() => undefined);
        if (completedToolMutation) {
          await refreshCart();
        }
        return;
      }

      if (receivedCompleted) {
        await loadConversation(activeId);
        setLiveTools([]);
        setStreamingText("");
      } else if (!streamErrored) {
        // Reconcile if the connection closed before emitting assistant.completed.
        await loadConversation(activeId).catch(() => undefined);
      }

      if (completedToolMutation) {
        await refreshCart();
      }
    } catch (err) {
      cancelRaf();
      if (controller.signal.aborted) {
        if (completedToolMutation) {
          await refreshCart();
        }
        return;
      }
      setError(parseErrorMessage(err, "Failed to reach Twiggy Genie. Please try again."));
      setLastFailedMessage(text);
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setInput(text);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendText(input);
  };

  const handleAddDish = async (dishSourceId: string) => {
    setAddingDishId(dishSourceId);
    setCartNotice(null);
    setError(null);
    try {
      await addItem(dishSourceId, 1);
      setCartNotice("Dish added to your cart.");
    } catch (err) {
      setError(parseErrorMessage(err, "Could not add dish to cart."));
    } finally {
      setAddingDishId(null);
    }
  };

  return (
    <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12 lg:px-8">
      <section className="flex min-h-[75vh] flex-col rounded-3xl border border-stone-200 bg-white shadow-xs lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-base font-semibold text-ink-900">Twiggy Genie</h1>
              <p className="flex items-center gap-1 text-xs text-ink-500">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                {user?.city} · {DIET_LABELS[user?.diet ?? "veg"]}
                {user && user.allergens.length > 0
                  ? ` · Excludes ${user.allergens.join(", ")}`
                  : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {conversations.length > 1 && (
              <label className="sr-only" htmlFor="conv-select">
                Select conversation
              </label>
            )}
            {conversations.length > 1 && (
              <select
                id="conv-select"
                value={activeId ?? ""}
                onChange={(e) => void loadConversation(e.target.value)}
                disabled={sending}
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs text-ink-700 disabled:opacity-50"
              >
                {conversations.map((c, idx) => (
                  <option key={c.id} value={c.id}>
                    Chat {conversations.length - idx}
                  </option>
                ))}
              </select>
            )}
            <Button variant="secondary" size="sm" onClick={() => void createNewConversation()}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New chat
            </Button>
          </div>
        </div>

        <div ref={messagesContainerRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {error && (
            <Alert tone="error">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{error}</span>
                {lastFailedMessage && !sending && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void sendText(lastFailedMessage)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry
                  </Button>
                )}
              </div>
            </Alert>
          )}
          {streamNotice && <Alert tone="info">{streamNotice}</Alert>}
          {cartNotice && <Alert tone="success">{cartNotice}</Alert>}

          <div className="max-w-[90%] rounded-2xl rounded-tl-sm bg-stone-100 px-4 py-3 text-sm leading-relaxed text-ink-900">
            {WELCOME_MESSAGE}
          </div>

          {messages.length === 0 && !bootstrapping && (
            <div className="flex flex-wrap gap-2 pt-1">
              {SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendText(prompt)}
                  className="cursor-pointer rounded-full border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-medium text-ink-700 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.role === "user";
            return (
              <div key={msg.id} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
                <div
                  className={`max-w-[90%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    isUser
                      ? "rounded-tr-sm bg-brand-600 text-white"
                      : msg.status === "ERROR"
                        ? "rounded-tl-sm border border-red-200 bg-red-50 text-red-900"
                        : "rounded-tl-sm bg-stone-100 text-ink-900"
                  }`}
                >
                  {msg.content}
                </div>
                {!isUser && msg.status === "CONFIRMATION_REQUIRED" && (
                  <Badge tone="warn" className="mt-1.5">
                    Explicit confirmation required before placing order
                  </Badge>
                )}
                {!isUser && msg.toolTrace.length > 0 && (
                  <div className="w-full max-w-[90%]">
                    <ToolTraceAccordion trace={msg.toolTrace} />
                  </div>
                )}
              </div>
            );
          })}

          {liveTools.length > 0 && <LiveToolProgress steps={liveTools} />}

          {sending && streamingText && (
            <div className="flex flex-col items-start">
              <div
                aria-live="polite"
                className="max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-tl-sm bg-stone-100 px-4 py-3 text-sm leading-relaxed text-ink-900"
              >
                {streamingText}
                <span
                  className="ml-0.5 inline-block h-4 w-1 animate-pulse rounded-sm bg-brand-500 align-middle"
                  aria-hidden="true"
                />
              </div>
            </div>
          )}

          {sending && !streamingText && liveTools.length === 0 && (
            <div
              role="status"
              className="inline-flex max-w-[75%] items-center gap-2 rounded-2xl rounded-tl-sm bg-stone-100 px-4 py-3 text-sm text-ink-500"
            >
              <Loader2 className="h-4 w-4 animate-spin text-brand-500" aria-hidden="true" />
              Thinking and checking real backend results...
            </div>
          )}

          {context?.pendingConfirmation && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-amber-950">
                    Pending Order Preview — {formatInr(context.pendingConfirmation.total)}
                  </p>
                  <p className="text-xs text-amber-800">
                    {context.pendingConfirmation.restaurantName} · Expires{" "}
                    {new Date(context.pendingConfirmation.expiresAt).toLocaleTimeString()}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Link to="/cart" className={buttonClasses({ variant: "secondary", size: "sm" })}>
                    Open checkout
                  </Link>
                  {!context.pendingConfirmation.requiresAdditionalConfirmation && (
                    <Button
                      size="sm"
                      disabled={sending}
                      onClick={() => void sendText("Yes, place the order")}
                    >
                      Confirm &amp; place order
                    </Button>
                  )}
                </div>
              </div>
              {context.pendingConfirmation.requiresAdditionalConfirmation && (
                <p className="mt-2 text-xs font-medium text-amber-900">
                  Order exceeds {formatInr(context.pendingConfirmation.highValueThreshold)}. Use{" "}
                  <strong>Open checkout</strong> to review and explicitly acknowledge this
                  high-value total.
                </p>
              )}
            </div>
          )}

          {context && context.lastRestaurants.length > 0 && (
            <div className="pt-2">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
                Recent matching restaurants
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {context.lastRestaurants.slice(0, 4).map((r) => (
                  <RestaurantCard
                    key={r.sourceId}
                    restaurant={r}
                    onSelect={(id) => void sendText(`Show me the menu of ${id}`)}
                  />
                ))}
              </div>
            </div>
          )}

          {context && context.lastDishes.length > 0 && (
            <div className="pt-2">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">
                Recommended dishes
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {context.lastDishes.slice(0, 4).map((d) => (
                  <DishCard
                    key={d.sourceId}
                    dish={d}
                    adding={addingDishId === d.sourceId}
                    onAdd={(id) => void handleAddDish(id)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="border-t border-stone-100 p-4">
          <div className="flex items-end gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Message Twiggy Genie
            </label>
            <input
              id="chat-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending || bootstrapping || !activeId}
              placeholder="Ask for spicy vegetarian food, check your cart, or refine your order..."
              className="flex-1 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm text-ink-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none disabled:bg-stone-50"
            />
            {sending ? (
              <Button
                type="button"
                variant="secondary"
                size="lg"
                onClick={stopGeneration}
                aria-label="Stop generation"
              >
                <Square className="h-4 w-4 fill-current" aria-hidden="true" />
                <span className="hidden sm:inline">Stop</span>
              </Button>
            ) : (
              <Button
                type="submit"
                disabled={!input.trim() || bootstrapping || !activeId}
                size="lg"
                aria-label="Send message"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Send</span>
              </Button>
            )}
          </div>
        </form>
      </section>

      <div className="lg:col-span-4">
        <div className="lg:sticky lg:top-22">
          <CartPanel compact />
        </div>
      </div>
    </div>
  );
}
