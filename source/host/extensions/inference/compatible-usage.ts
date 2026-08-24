export interface CompatibleUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly [key: string]: unknown;
}

function safeTokenCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

export function sanitizeCompatibleUsage(
  usage: Record<string, unknown>,
): CompatibleUsage {
  const promptTokens = safeTokenCount(usage.promptTokens);
  const completionTokens = safeTokenCount(usage.completionTokens);
  return {
    ...usage,
    promptTokens,
    completionTokens,
    totalTokens:
      safeTokenCount(usage.totalTokens) || promptTokens + completionTokens,
  };
}

export async function* sanitizeCompatibleFullStream(
  stream: AsyncIterable<any>,
): AsyncIterable<any> {
  for await (const event of stream) {
    yield event?.type === "finish" && event.usage != null
      ? { ...event, usage: sanitizeCompatibleUsage(event.usage) }
      : event;
  }
}
