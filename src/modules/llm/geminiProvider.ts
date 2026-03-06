import { LLMProvider, StreamCallbacks } from "./provider";
import { ChatMessage } from "./types";
import { parseSSEStream } from "./streamParser";

export class GeminiProvider implements LLMProvider {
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

    const systemMessage = messages.find((m) => m.role === "system")?.content;
    const chatMessages = messages.filter((m) => m.role !== "system");

    const formattedMessages = chatMessages.map((m) => {
      if (m.role === "tool") {
        return {
          role: "function",
          parts: [
            {
              functionResponse: {
                name: (m as any).toolCallName || "tool", // requires name from the tool call
                response: { content: m.content },
              },
            },
          ],
        };
      }
      if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: "model",
          parts: [
            ...(m.content ? [{ text: m.content }] : []),
            ...m.toolCalls.map((tc) => ({
              functionCall: {
                name: tc.name,
                args: JSON.parse(tc.arguments || "{}"),
              },
            })),
          ],
        };
      }
      return {
        role: m.role === "assistant" ? "model" : m.role,
        parts: [{ text: m.content }],
      };
    });

    const geminiTools =
      tools && tools.length > 0
        ? [
            {
              functionDeclarations: tools.map((t) => ({
                name: t.name,
                description: t.description || "",
                parameters: t.parameters,
              })),
            },
          ]
        : undefined;

    const body: any = {
      contents: formattedMessages,
    };

    if (systemMessage) {
      body.systemInstruction = {
        role: "system",
        parts: [{ text: systemMessage }],
      };
    }

    if (geminiTools) {
      body.tools = geminiTools;
    }

    try {
      const url = `${this.endpoint}/v1beta/models/${this.model}:streamGenerateContent?key=${this.apiKey}&alt=sse`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: abortSignal,
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text}`);
      }

      await parseSSEStream(res, (data: any) => {
        const candidate = data.candidates?.[0];
        if (!candidate) return;

        const part = candidate.content?.parts?.[0];
        if (!part) return;

        if (part.text) {
          fullContent += part.text;
          callbacks.onToken(part.text);
        }

        if (part.functionCall) {
          functionCallName = part.functionCall.name;
          functionCallArgs = JSON.stringify(part.functionCall.args || {});
        }
      });

      if (functionCallName) {
        callbacks.onToolCall({
          name: functionCallName,
          arguments: functionCallArgs,
        });
        callbacks.onComplete({
          role: "assistant",
          content: fullContent,
          toolCalls: [{ name: functionCallName, arguments: functionCallArgs }],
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
    const url = `${this.endpoint}/v1beta/models/${this.model}?key=${this.apiKey}`;
    const res = await fetch(url, { method: "GET" });
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      // Keep going, fetch might fail for a bunch of reasons, let's just make sure it's 200.
    }
    if (!res.ok) throw new Error("Invalid API Key or Endpoint");
    return true;
  }
}
