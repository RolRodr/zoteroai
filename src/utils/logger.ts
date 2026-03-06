export function safeLogError(error: unknown, context?: string): void {
  const normalizedError =
    error instanceof Error ? error : new Error(String(error));
  const message = context
    ? new Error(`${context}: ${normalizedError.message}`)
    : normalizedError;

  try {
    Zotero.logError(message);
  } catch {
    try {
      Zotero.debug(`[ZoteroAI] ${message.message}`);
    } catch {
      // No-op: avoid throwing from logging paths
    }
  }
}
