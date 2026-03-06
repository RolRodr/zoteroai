import { Conversation, ChatMessage } from "./llm/types";
import { config } from "../../package.json";
import { safeLogError } from "../utils/logger";

interface ConversationMetadata {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

interface ConversationIndex {
  version: string;
  conversations: ConversationMetadata[];
}

const MAX_HISTORY_MESSAGES = 20;
const MAX_CONTEXT_ITEMS = 5;
const MAX_CONTEXT_ABSTRACT_CHARS = 1000;

export class ConversationManager {
  private conversations: Map<string, Conversation> = new Map();
  private storageKey = `${config.prefsPrefix}.conversations`;
  private baseDir: string;
  private conversationsDir: string;
  private indexPath: string;
  private initialized: boolean = false;

  constructor() {
    // Initialize paths
    const dataDir = Zotero.DataDirectory.dir;
    this.baseDir = PathUtils.join(dataDir, "chatbot-plugin");
    this.conversationsDir = PathUtils.join(this.baseDir, "conversations");
    this.indexPath = PathUtils.join(this.baseDir, "index.json");
    
    this.initialize();
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    
    try {
      // Create directory structure
      await this.ensureDirectoryStructure();
      
      // Migrate old data from preferences if exists
      await this.migrateFromPreferences();
      
      // Load conversations from file system
      await this.loadFromFileSystem();
      
      this.initialized = true;
    } catch (e) {
      safeLogError(e, "Failed to initialize conversation storage");
    }
  }

  private async ensureDirectoryStructure(): Promise<void> {
    try {
      // Create base directory
      await Zotero.File.createDirectoryIfMissingAsync(this.baseDir);
      
      // Create conversations subdirectory
      await Zotero.File.createDirectoryIfMissingAsync(this.conversationsDir);
      
      // Create index.json if it doesn't exist
      const indexExists = await IOUtils.exists(this.indexPath);
      if (!indexExists) {
        const emptyIndex: ConversationIndex = {
          version: "1.0",
          conversations: [],
        };
        await IOUtils.writeJSON(this.indexPath, emptyIndex);
      }
    } catch (e) {
      throw new Error("Failed to create directory structure: " + e);
    }
  }

  private async migrateFromPreferences(): Promise<void> {
    try {
      const stored = Zotero.Prefs.get(this.storageKey, true) as string;
      if (stored) {
        const data = JSON.parse(stored);
        if (Array.isArray(data) && data.length > 0) {
          Zotero.log("ZoteroAI: Migrating conversations from preferences to file system");
          
          for (const conv of data) {
            await this.saveConversationToFile(conv);
          }
          
          // Clear old preference data after successful migration
          Zotero.Prefs.clear(this.storageKey, true);
          Zotero.log("ZoteroAI: Migration complete");
        }
      }
    } catch (e) {
      safeLogError(e, "Failed to migrate from preferences");
    }
  }

  private async loadFromFileSystem(): Promise<void> {
    try {
      const indexExists = await IOUtils.exists(this.indexPath);
      if (!indexExists) return;
      
      const index: ConversationIndex = await IOUtils.readJSON(this.indexPath);
      
      // Load each conversation
      for (const meta of index.conversations) {
        try {
          const convPath = PathUtils.join(
            this.conversationsDir,
            `${meta.id}.json`,
          );
          const convExists = await IOUtils.exists(convPath);
          
          if (convExists) {
            const conv: Conversation = await IOUtils.readJSON(convPath);
            this.conversations.set(conv.id, conv);
          }
        } catch (e) {
          safeLogError(e, `Failed to load conversation ${meta.id}`);
        }
      }
    } catch (e) {
      safeLogError(e, "Failed to load conversations from file system");
    }
  }

  private async saveConversationToFile(conv: Conversation): Promise<void> {
    try {
      // Save individual conversation file
      const convPath = PathUtils.join(this.conversationsDir, `${conv.id}.json`);
      await IOUtils.writeJSON(convPath, conv);
      
      // Update index
      await this.updateIndex(conv);
    } catch (e) {
      throw new Error(`Failed to save conversation ${conv.id}: ${e}`);
    }
  }

  private async updateIndex(conv: Conversation): Promise<void> {
    try {
      const index: ConversationIndex = await IOUtils.readJSON(this.indexPath);
      
      // Find or create metadata entry
      let meta = index.conversations.find((m) => m.id === conv.id);
      const now = Date.now();
      
      if (meta) {
        meta.title = conv.title;
        meta.updatedAt = now;
        meta.messageCount = conv.messages.length;
      } else {
        meta = {
          id: conv.id,
          title: conv.title,
          createdAt: now,
          updatedAt: now,
          messageCount: conv.messages.length,
        };
        index.conversations.push(meta);
      }
      
      // Sort by updatedAt descending (most recent first)
      index.conversations.sort((a, b) => b.updatedAt - a.updatedAt);
      
      await IOUtils.writeJSON(this.indexPath, index);
    } catch (e) {
      throw new Error("Failed to update index: " + e);
    }
  }

  private async deleteConversationFile(id: string): Promise<void> {
    try {
      // Delete conversation file
      const convPath = PathUtils.join(this.conversationsDir, `${id}.json`);
      const exists = await IOUtils.exists(convPath);
      if (exists) {
        await IOUtils.remove(convPath);
      }
      
      // Remove from index
      const index: ConversationIndex = await IOUtils.readJSON(this.indexPath);
      index.conversations = index.conversations.filter((m) => m.id !== id);
      await IOUtils.writeJSON(this.indexPath, index);
    } catch (e) {
      throw new Error(`Failed to delete conversation file ${id}: ${e}`);
    }
  }

  createConversation(id: string): Conversation {
    const conv: Conversation = {
      id,
      title: "New Chat",
      messages: [],
    };
    this.conversations.set(id, conv);
    this.saveConversationToFile(conv).catch((e) => {
      safeLogError(e, "Failed to save new conversation");
    });
    return conv;
  }

  getConversation(id: string): Conversation {
    return this.conversations.get(id) || this.createConversation(id);
  }

  addMessage(id: string, message: ChatMessage) {
    const conv = this.getConversation(id);
    conv.messages.push(message);

    // Auto-title from first user message
    if (
      conv.messages.filter((m) => m.role === "user").length === 1 &&
      message.role === "user"
    ) {
      const text = message.content || "";
      conv.title = text.length > 30 ? text.substring(0, 30) + "..." : text;
    }
    
    this.saveConversationToFile(conv).catch((e) => {
      safeLogError(e, "Failed to save conversation after adding message");
    });
  }

  buildMessagesForLLM(
    id: string,
    systemPrompt: string,
    contextItems: any[],
  ): ChatMessage[] {
    const conv = this.getConversation(id);
    const messages: ChatMessage[] = [];

    // 1. System Prompt
    let fullSystem =
      systemPrompt ||
      "You are a helpful Zotero AI assistant. You can search the user's library and read attachments. Always reuse tool-provided link fields directly: for items use 'itemMarkdownLink' when available (otherwise 'itemLink'); for attachments use 'markdownLink' (otherwise 'link'). Do not construct or rewrite Zotero links yourself. For tagging requests, tag only items that currently have no tags, and keep each article to 3-5 total tags that capture domain(s), methodology, and theme. Tagging decisions must be based on metadata abstracts (and title/creators/notes if needed), not full-text attachments. Do not call read_attachment for tagging tasks. If the user provides a collection name instead of numeric ID, first call get_collection_ids_by_name. For bulk tagging, process one specified collection per request, first call list_untagged_items_in_collection, and then call bulk_tag_untagged_items_in_collection.";

    // 2. Attached Context
    if (contextItems && contextItems.length > 0) {
      fullSystem +=
        "\n\nContext - Attached Zotero Items in this conversation:\n";
      contextItems.slice(0, MAX_CONTEXT_ITEMS).forEach((item) => {
        const abstract =
          typeof item.abstract === "string"
            ? item.abstract.slice(0, MAX_CONTEXT_ABSTRACT_CHARS)
            : "None";
        fullSystem += `ID: ${item.id}\nTitle: ${item.title}\nAuthors: ${item.creators ? item.creators.join(", ") : "Unknown"}\nAbstract: ${abstract || "None"}\n\n`;
      });

      if (contextItems.length > MAX_CONTEXT_ITEMS) {
        fullSystem += `Note: ${contextItems.length - MAX_CONTEXT_ITEMS} additional attached item(s) were omitted for performance.\n`;
      }
    }

    messages.push({ role: "system", content: fullSystem });

    // 3. Chat History
    const historyStart = Math.max(0, conv.messages.length - MAX_HISTORY_MESSAGES);
    const recentMessages = conv.messages.slice(historyStart);
    messages.push(...recentMessages);

    return messages;
  }

  clear(id: string) {
    const conv = this.getConversation(id);
    conv.messages = [];
    conv.title = "New Chat";
    this.saveConversationToFile(conv).catch((e) => {
      safeLogError(e, "Failed to save conversation after clearing");
    });
  }

  getAllConversations(): Conversation[] {
    return Array.from(this.conversations.values());
  }

  deleteConversation(id: string): void {
    this.conversations.delete(id);
    this.deleteConversationFile(id).catch((e) => {
      safeLogError(e, "Failed to delete conversation file");
    });
  }
}
