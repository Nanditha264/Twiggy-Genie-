import type { AgentToolCallTrace } from "@twiggy/shared-types";
import { sanitizeTraceArguments } from "@twiggy/agent-core";

/**
 * Strips any potential API keys, JWTs, confirmation IDs, passwords, or DB URLs
 * from text written to evaluation reports or logs.
 */
export function sanitizeReportText(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[REDACTED_JWT]")
    .replace(/AIza[0-9A-Za-z_-]{35}/g, "[REDACTED_API_KEY]")
    .replace(/postgres(?:ql)?:\/\/[^@\s"']+@/gi, "postgresql://[REDACTED]@")
    .replace(
      /("?(?:confirmationId|token|jwt|apiKey|password|secret)"?\s*[:=]\s*"?)[^"\s,}]+/gi,
      "$1[REDACTED]",
    );
}

export function sanitizeToolTrace(trace: readonly AgentToolCallTrace[]): AgentToolCallTrace[] {
  return trace.map((entry) => ({
    ...entry,
    arguments: sanitizeTraceArguments(entry.arguments),
  }));
}

export function containsSecretLeak(text: string, knownSecrets: readonly string[] = []): boolean {
  if (/AIza[0-9A-Za-z_-]{35}/.test(text)) {
    return true;
  }
  if (/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/.test(text)) {
    return true;
  }
  if (/postgres(?:ql)?:\/\/[^@\s"']+@/i.test(text)) {
    return true;
  }
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 16 && text.includes(secret)) {
      return true;
    }
  }
  return false;
}
