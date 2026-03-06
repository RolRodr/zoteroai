import { ChatMessage } from "./types";

export interface StreamCallbacks {
  onToken: (token: string) => void;
  onToolCall: (toolCall: any) => void;
  onComplete: (fullMessage: ChatMessage) => void;
  onError: (error: Error) => void;
}

export interface LLMProvider {
  chat(
    messages: ChatMessage[],
    tools: any[],
    callbacks: StreamCallbacks,
    abortSignal?: AbortSignal,
  ): Promise<void>;
  validateConnection(): Promise<boolean>;
}
