import { LLMProvider, StreamCallbacks } from "./provider";
import { ChatMessage } from "./types";
import { parseSSEStream } from "./streamParser";

export class AnthropicProvider implements LLMProvider {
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

    // Separate system messages
    const systemMessage = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n");
    const chatMessages = messages.filter((m) => m.role !== "system");

    // Format for Anthropic
    const formattedMessages = chatMessages.map((m) => {
      if (m.role === "tool") {
        return {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: (m as any).toolCallId || "tool_call_1",
              content: m.content,
            },
          ],
        };
      }

      if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
        const contentBlocks: any[] = [];
        if (m.content) {
          contentBlocks.push({ type: "text", text: m.content });
        }
        m.toolCalls.forEach((tc) => {
          contentBlocks.push({
            type: "tool_use",
            id: tc.id || "tool_call_1",
            name: tc.name,
            input: JSON.parse(tc.arguments || "{}"),
          });
        });
        return {
          role: "assistant",
          content: contentBlocks,
        };
      }

      return {
        role: m.role,
        content: m.content,
      };
    });

    // Format tools
    const anthropicTools =
      tools && tools.length > 0
        ? tools.map((t) => ({
            name: t.name,
            description: t.description || "",
            input_schema: t.parameters,
          }))
        : undefined;

    try {
      const res = await fetch(`${this.endpoint}/v1/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: this.model,
          system: systemMessage,
          messages: formattedMessages,
          tools: anthropicTools,
          stream: true,
          max_tokens: 4096,
        }),
        signal: abortSignal,
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text}`);
      }

      let currentToolId = "tool_call_1";

      await parseSSEStream(res, (data: any) => {
        if (data.type === "content_block_start") {
          const block = data.content_block;
          if (block && block.type === "tool_use") {
            functionCallName = block.name;
            currentToolId = block.id;
          }
        } else if (data.type === "content_block_delta") {
          const delta = data.delta;
          if (!delta) return;

          if (delta.type === "text_delta") {
            const text = delta.text;
            fullContent += text;
            callbacks.onToken(text);
          } else if (delta.type === "input_json_delta") {
            functionCallArgs += delta.partial_json;
          }
        }
      });

      if (functionCallName) {
        callbacks.onToolCall({
          id: currentToolId,
          name: functionCallName,
          arguments: functionCallArgs,
        });
        callbacks.onComplete({
          role: "assistant",
          content: fullContent,
          toolCalls: [
            {
              id: currentToolId,
              name: functionCallName,
              arguments: functionCallArgs,
            },
          ],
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
    const res = await fetch(`${this.endpoint}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
      }),
    });
    if (res.status === 401) throw new Error("Invalid API Key");
    return true;
  }
}
