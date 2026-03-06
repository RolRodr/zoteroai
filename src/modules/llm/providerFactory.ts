import { LLMProvider } from "./provider";
import { ProviderType } from "./types";
import { OpenAIProvider } from "./openaiProvider";
import { AnthropicProvider } from "./anthropicProvider";
import { GeminiProvider } from "./geminiProvider";
import { AzureOpenAIProvider } from "./azureOpenAIProvider";

export function createProvider(
  type: ProviderType,
  endpoint: string,
  apiKey: string,
  model: string,
): LLMProvider {
  switch (type) {
    case "openai":
      return new OpenAIProvider(endpoint, apiKey, model);
    case "anthropic":
      return new AnthropicProvider(endpoint, apiKey, model);
    case "gemini":
      return new GeminiProvider(endpoint, apiKey, model);
    case "azure":
      return new AzureOpenAIProvider(endpoint, apiKey, model);
    default:
      throw new Error("Unknown provider type");
  }
}
