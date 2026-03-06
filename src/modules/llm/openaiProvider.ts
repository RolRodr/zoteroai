import { LLMProvider, StreamCallbacks } from "./provider";
import { ChatMessage } from "./types";
import { parseSSEStream } from "./streamParser";

function normalizeToolArgsForApi(rawArgs: unknown): string {
  const raw = typeof rawArgs === "string" ? rawArgs : "";
  try {
    const parsed = JSON.parse(raw || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return "{}";
    }
    return JSON.stringify(parsed);
  } catch {
    return "{}";
  }
}

export class OpenAIProvider implements LLMProvider {
  private endpoint: string;
  private apiKey: string;
  private model: string;

  constructor(endpoint: string, apiKey: string, model: string) {
    this.endpoint = endpoint.replace(/\/$/, "");
    this.apiKey = apiKey;
    this.model = model;
  }

  async chat(
    messages: ChatMessage[],
    tools: any[],
    callbacks: StreamCallbacks,
    abortSignal?: AbortSignal,
  ): Promise<void> {
    let fullContent = "";
    let functionCallName = "";
    let functionCallArgs = "";
    let toolCallId = "";
    let activeToolCallIndex: number | null = null;

    const oaiTools =
      tools && tools.length > 0
        ? tools.map((t) => ({
            type: "function",
            function: t,
          }))
        : undefined;

    // Format messages for OpenAI API
    const formattedMessages = messages.map((m) => {
      if (m.role === "tool" && (m as any).toolCallId) {
        return {
          role: "tool",
          tool_call_id: (m as any).toolCallId,
          content: m.content,
        };
      }
      if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: "assistant",
          content: m.content || null,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function",
            function: {
              name: tc.name,
              arguments: normalizeToolArgsForApi(tc.arguments),
            },
          })),
        };
      }
      return {
        role: m.role,
        content: m.content,
      };
    });

    try {
      const res = await fetch(`${this.endpoint}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: formattedMessages,
          tools: oaiTools,
          stream: true,
        }),
        signal: abortSignal,
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text}`);
      }

      await parseSSEStream(res, (data: any) => {
        const delta = data.choices?.[0]?.delta;
        if (!delta) return;

        if (delta.content) {
          fullContent += delta.content;
          callbacks.onToken(delta.content);
        }

        if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
          for (const toolCall of delta.tool_calls) {
            const currentIndex =
              typeof toolCall.index === "number"
                ? toolCall.index
                : activeToolCallIndex ?? 0;

            if (activeToolCallIndex === null) {
              activeToolCallIndex = currentIndex;
            }

            if (currentIndex !== activeToolCallIndex) {
              continue;
            }

            if (toolCall.id) {
              toolCallId = toolCall.id;
            }
            if (toolCall.function?.name) {
              functionCallName = toolCall.function.name;
            }
            if (toolCall.function?.arguments) {
              functionCallArgs += toolCall.function.arguments;
            }
          }
        }
      });

      if (functionCallName) {
        callbacks.onToolCall({
          id: toolCallId,
          name: functionCallName,
          arguments: functionCallArgs,
        });
        callbacks.onComplete({
          role: "assistant",
          content: fullContent,
          toolCalls: [{ id: toolCallId, name: functionCallName, arguments: functionCallArgs }],
        });
      } else {
        callbacks.onComplete({
          role: "assistant",
          content: fullContent,
        });
      }
    } catch (err: any) {
      if (err.name !== "AbortError") {
        callbacks.onError(err);
      }
    }
  }

  async validateConnection(): Promise<boolean> {
    const res = await fetch(`${this.endpoint}/v1/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
    });
    if (res.status === 401) throw new Error("Invalid API Key");
    return true;
  }
}
