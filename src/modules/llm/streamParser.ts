import { safeLogError } from "../../utils/logger";

export async function parseSSEStream(
  response: Response,
  onChunk: (data: any) => void,
) {
  if (!response.body) return;

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await (reader as any).read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n\n");
      buffer = lines.pop() || ""; // KEEP THE INCOMPLETE CHUNK!

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (trimmed.startsWith("data: ")) {
          const dataStr = trimmed.slice(6);
          if (dataStr === "[DONE]") continue;

          try {
            const parsed = JSON.parse(dataStr);
            onChunk(parsed);
          } catch (e) {
            safeLogError(e, `Failed to parse SSE chunk: ${dataStr}`);
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
