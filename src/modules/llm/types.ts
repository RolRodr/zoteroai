export interface ChatMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCalls?: any[];
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
}

export type ProviderType = "openai" | "anthropic" | "gemini" | "azure";
