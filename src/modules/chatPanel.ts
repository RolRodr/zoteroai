import { ConversationManager } from "./conversationManager";
import { MessageRenderer } from "./messageRenderer";
import { createProvider } from "./llm/providerFactory";
import { executeTool } from "./llm/toolExecutor";
import { zoteroTools } from "./llm/toolDefinitions";
import { config } from "../../package.json";
import { getItemDetails } from "./zoteroTools";
import { safeLogError } from "../utils/logger";

declare const addon: any;

const conversationManager = new ConversationManager();
let currentConvId = "default";
let renderer: MessageRenderer | null = null;
let activeAbortController: AbortController | null = null;
let isStreamingResponse = false;
let activeStreamingMessage: { finalize: () => void } | null = null;

function createAbortControllerSafe(): AbortController | null {
  const abortControllerCtor = (globalThis as any).AbortController;
  if (typeof abortControllerCtor !== "function") {
    return null;
  }

  try {
    return new abortControllerCtor();
  } catch {
    return null;
  }
}

function isRequestAborted(): boolean {
  return activeAbortController?.signal?.aborted === true;
}

const PANEL_ID = "zoteroai-panel";
const SPLITTER_ID = "zoteroai-splitter";

let mainWindow: _ZoteroTypes.MainWindow | null = null;

function setSendButtonStreamingState(streaming: boolean): void {
  if (!mainWindow) return;

  const sendBtn = mainWindow.document.getElementById("zoteroai-send-btn") as any;
  if (!sendBtn) return;

  if (streaming) {
    sendBtn.setAttribute("label", "■");
    sendBtn.setAttribute("tooltiptext", "Stop");
  } else {
    sendBtn.setAttribute("label", "↑");
    sendBtn.setAttribute("tooltiptext", "Send");
  }
}

function stopActiveResponse(): void {
  if (!isStreamingResponse) return;

  try {
    activeAbortController?.abort();
  } catch {
    // Ignore abort exceptions
  }

  try {
    activeStreamingMessage?.finalize();
  } catch {
    // Ignore finalize exceptions
  }

  activeStreamingMessage = null;
  activeAbortController = null;
  isStreamingResponse = false;
  setSendButtonStreamingState(false);
}

export function registerChatPanelMenus(): void {
  // Register menus globally (called once at startup)
  Zotero.MenuManager.registerMenu({
    menuID: "zoteroai-view-menu",
    pluginID: config.addonID,
    target: "main/menubar/view",
    menus: [
      {
        menuType: "menuitem",
        l10nID: "zoteroai-menuitem-label",
        onCommand: () => {
          toggleChatPanel();
        },
      },
    ],
  });

  Zotero.MenuManager.registerMenu({
    menuID: "zoteroai-tools-menu",
    pluginID: config.addonID,
    target: "main/menubar/tools",
    menus: [
      {
        menuType: "menuitem",
        l10nID: "zoteroai-menuitem-label",
        onCommand: () => {
          toggleChatPanel();
        },
      },
    ],
  });
}

export async function initChatPanel(
  win: _ZoteroTypes.MainWindow,
): Promise<void> {
  mainWindow = win;

  // Load stylesheet
  const doc = win.document;
  const link = doc.createElementNS("http://www.w3.org/1999/xhtml", "link") as HTMLLinkElement;
  link.rel = "stylesheet";
  link.href = `chrome://${config.addonRef}/content/zoteroPane.css`;
  doc.documentElement?.appendChild(link);

  // Inject splitter and panel into #zotero-trees (after #zotero-context-pane)
  const treesContainer = win.document.getElementById("zotero-trees");
  if (!treesContainer) return;

  // Check if already injected
  if (win.document.getElementById(PANEL_ID)) return;

  // Create Splitter
  const splitter = (win.document as any).createXULElement("splitter") as any;
  splitter.id = SPLITTER_ID;
  splitter.hidden = true;
  splitter.setAttribute("collapse", "after");
  splitter.setAttribute("resizebefore", "closest");
  splitter.setAttribute("resizeafter", "closest");
  treesContainer.appendChild(splitter);

  // Create Panel
  const panel = (win.document as any).createXULElement("vbox") as any;
  panel.id = PANEL_ID;
  panel.hidden = true;
  panel.style.width = "400px";
  panel.style.minWidth = "300px";
  panel.style.maxWidth = "600px";
  panel.style.overflow = "hidden";

  // Header
  const header = (win.document as any).createXULElement("vbox");
  header.id = "zoteroai-header";
  panel.appendChild(header);

  const titleBox = (win.document as any).createXULElement("hbox");
  titleBox.className = "zoteroai-title-box";
  const title = (win.document as any).createXULElement("label");
  title.setAttribute("value", "ZoteroAI");
  title.className = "zoteroai-title";
  titleBox.appendChild(title);

  // Add conversation history button
  const historyBtn = (win.document as any).createXULElement("toolbarbutton");
  historyBtn.className = "zoteroai-history-btn";
  historyBtn.setAttribute("tooltiptext", "Chat History");
  historyBtn.setAttribute("type", "menu");
  const historyMenu = (win.document as any).createXULElement("menupopup");
  historyBtn.appendChild(historyMenu);
  
  // Populate menu when it opens
  historyMenu.addEventListener("popupshowing", () => {
    updateHistoryMenu(win, historyMenu);
  });
  
  titleBox.appendChild(historyBtn);

  const newBtn = (win.document as any).createXULElement("toolbarbutton");
  newBtn.className = "zoteroai-new-btn";
  newBtn.setAttribute("tooltiptext", "New Chat");
  newBtn.addEventListener("command", () => {
    if (typeof addon !== "undefined" && addon.data?.ztoolkit) {
      addon.data.ztoolkit.log("New chat clicked");
    }
    
    // Generate a new conversation ID  
    currentConvId = `chat-${Date.now()}`;
    conversationManager.createConversation(currentConvId);
    
    if (renderer) renderer.clear();

    const attachBar = win.document.getElementById("zoteroai-attach-bar");
    if (attachBar) {
      while (attachBar.firstChild) attachBar.removeChild(attachBar.firstChild);
    }
    const textarea = win.document.getElementById(
      "zoteroai-textarea",
    ) as HTMLTextAreaElement;
    if (textarea) textarea.value = "";
  });
  titleBox.appendChild(newBtn);

  const closeBtn = (win.document as any).createXULElement("toolbarbutton");
  closeBtn.className = "zoteroai-close-btn";
  closeBtn.setAttribute("tooltiptext", "Close");
  closeBtn.addEventListener("command", toggleChatPanel);
  titleBox.appendChild(closeBtn);

  header.appendChild(titleBox);

  // Attach Bar
  const attachBar = (win.document as any).createXULElement("hbox");
  attachBar.id = "zoteroai-attach-bar";
  panel.appendChild(attachBar);

  // Messages
  const messagesContainer = (win.document as any).createXULElement("vbox") as any;
  messagesContainer.id = "zoteroai-messages";
  messagesContainer.setAttribute("flex", "1");
  messagesContainer.style.overflowY = "auto";
  panel.appendChild(messagesContainer);

  // Loading indicator (removed - no longer showing "Thinking...")

  renderer = new MessageRenderer(win.document, messagesContainer);

  // Input Area
  const inputArea = (win.document as any).createXULElement("vbox");
  inputArea.id = "zoteroai-input-area";
  panel.appendChild(inputArea);

  const inputBox = (win.document as any).createXULElement("hbox");
  inputBox.id = "zoteroai-input-box";
  inputBox.setAttribute("align", "center");
  
  // Plus button for attachments
  const attachBtn = (win.document as any).createXULElement("button");
  attachBtn.id = "zoteroai-attach-btn";
  attachBtn.setAttribute("label", "📎");
  attachBtn.setAttribute("tooltiptext", "Attach Items");
  attachBtn.addEventListener("command", attachSelectedItems);
  inputBox.appendChild(attachBtn);
  
  const textarea = win.document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "textarea",
  ) as HTMLTextAreaElement;
  textarea.id = "zoteroai-textarea";
  textarea.style.flex = "1";
  textarea.setAttribute("placeholder", "Message ZoteroAI");
  textarea.setAttribute("rows", "1");
  textarea.addEventListener("keydown", handleInputKeyDown as EventListener);
  inputBox.appendChild(textarea);

  const sendBtn = (win.document as any).createXULElement("button");
  sendBtn.id = "zoteroai-send-btn";
  sendBtn.setAttribute("label", "↑");
  sendBtn.setAttribute("tooltiptext", "Send");
  sendBtn.addEventListener("command", handleSendClick);
  inputBox.appendChild(sendBtn);

  inputArea.appendChild(inputBox);

  treesContainer.appendChild(panel);

  // Add Toolbar Button
  const toolbar = win.document.getElementById("zotero-items-toolbar");
  if (toolbar) {
    const tbBtn = (win.document as any).createXULElement("toolbarbutton");
    tbBtn.id = "zoteroai-toolbar-button";
    tbBtn.className = "toolbarbutton-1";
    tbBtn.setAttribute("label", "ZoteroAI");
    tbBtn.setAttribute("tooltiptext", "Toggle ZoteroAI Chat");
    tbBtn.addEventListener("command", toggleChatPanel);
    toolbar.appendChild(tbBtn);
  }

  // Add Keyboard Shortcut (Ctrl/Cmd + Shift + L)
  const keyset = win.document.getElementById("mainKeyset");
  if (keyset) {
    const key = (win.document as any).createXULElement("key");
    key.id = "key_zoteroai_toggle";
    key.setAttribute("modifiers", "accel,shift");
    key.setAttribute("key", "L");
    key.setAttribute("oncommand", "void(0);"); // Placeholder
    key.addEventListener("command", (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      toggleChatPanel();
    });
    keyset.appendChild(key);
  }
}

export function cleanupChatPanel(): void {
  // Unregister menus
  Zotero.MenuManager.unregisterMenu("zoteroai-view-menu");
  Zotero.MenuManager.unregisterMenu("zoteroai-tools-menu");
}

export function toggleChatPanel(): void {
  if (!mainWindow) return;

  const panel = mainWindow.document.getElementById(PANEL_ID) as any;
  const splitter = mainWindow.document.getElementById(SPLITTER_ID) as any;

  if (panel && splitter) {
    const isHidden = panel.hidden;
    panel.hidden = !isHidden;
    splitter.hidden = !isHidden;

    if (typeof addon !== "undefined" && addon.data?.chat) {
      addon.data.chat.panelOpen = !isHidden;
    }

    if (!isHidden) {
      // When opening the panel, restore the conversation
      restoreConversation();
      
      const textarea = mainWindow.document.getElementById(
        "zoteroai-textarea",
      ) as HTMLTextAreaElement;
      if (textarea) textarea.focus();
    }
  }
}

function restoreConversation(): void {
  if (!mainWindow || !renderer) return;
  
  const conv = conversationManager.getConversation(currentConvId);
  renderer.clear();
  
  // Render all stored messages
  conv.messages.forEach((msg) => {
    if (msg.role === "user") {
      renderer!.renderUserMessage(msg.content);
    } else if (msg.role === "assistant" && msg.content) {
      renderer!.renderAssistantMessage(msg.content);
    }
  });
}

function updateHistoryMenu(win: _ZoteroTypes.MainWindow, menu: any): void {
  // Clear existing items
  while (menu.firstChild) {
    menu.removeChild(menu.firstChild);
  }
  
  const conversations = conversationManager.getAllConversations();
  
  // Sort by most recent (assuming ID contains timestamp)
  conversations.sort((a, b) => b.id.localeCompare(a.id));
  
  if (conversations.length === 0) {
    const emptyItem = (win.document as any).createXULElement("menuitem");
    emptyItem.setAttribute("label", "No chat history");
    emptyItem.setAttribute("disabled", "true");
    menu.appendChild(emptyItem);
    return;
  }
  
  // Show most recent 10 conversations
  conversations.slice(0, 10).forEach((conv) => {
    const item = (win.document as any).createXULElement("menuitem");
    item.setAttribute("label", conv.title);
    item.setAttribute("tooltiptext", conv.title);
    item.addEventListener("command", () => {
      switchToConversation(conv.id);
    });
    
    // Add checkmark for current conversation
    if (conv.id === currentConvId) {
      item.setAttribute("type", "checkbox");
      item.setAttribute("checked", "true");
    }
    
    menu.appendChild(item);

    const deleteItem = (win.document as any).createXULElement("menuitem");
    deleteItem.setAttribute("label", `x ${conv.title}`);
    deleteItem.setAttribute("tooltiptext", `Delete conversation: ${conv.title}`);
    deleteItem.addEventListener("command", () => {
      deleteConversationFromHistory(win, conv.id, conv.title);
    });
    menu.appendChild(deleteItem);
  });
  
  // Add separator and clear history option
  if (conversations.length > 0) {
    const separator = (win.document as any).createXULElement("menuseparator");
    menu.appendChild(separator);
    
    const clearItem = (win.document as any).createXULElement("menuitem");
    clearItem.setAttribute("label", "Clear All History");
    clearItem.addEventListener("command", () => {
      const confirmed = win.confirm(
        "Clear all chat history? This cannot be undone.",
      );
      if (!confirmed) {
        return;
      }

      // Clear all conversations
      conversations.forEach((conv) => conversationManager.deleteConversation(conv.id));
      currentConvId = `chat-${Date.now()}`;
      conversationManager.createConversation(currentConvId);
      if (renderer) renderer.clear();
      
      // Clear attached items
      if (mainWindow) {
        const attachBar = mainWindow.document.getElementById("zoteroai-attach-bar");
        if (attachBar) {
          while (attachBar.firstChild) attachBar.removeChild(attachBar.firstChild);
        }
      }
    });
    menu.appendChild(clearItem);
  }
}

function deleteConversationFromHistory(
  win: _ZoteroTypes.MainWindow,
  convId: string,
  convTitle: string,
): void {
  const confirmed = win.confirm(
    `Delete this conversation?\n\n${convTitle}`,
  );
  if (!confirmed) {
    return;
  }

  conversationManager.deleteConversation(convId);

  if (convId !== currentConvId) {
    return;
  }

  const remainingConversations = conversationManager.getAllConversations();
  const fallbackConversation = remainingConversations
    .sort((a, b) => b.id.localeCompare(a.id))[0];

  if (fallbackConversation) {
    currentConvId = fallbackConversation.id;
    restoreConversation();
  } else {
    currentConvId = `chat-${Date.now()}`;
    conversationManager.createConversation(currentConvId);
    if (renderer) renderer.clear();
  }

  if (mainWindow) {
    const attachBar = mainWindow.document.getElementById("zoteroai-attach-bar");
    if (attachBar) {
      while (attachBar.firstChild) attachBar.removeChild(attachBar.firstChild);
    }
  }
}

function switchToConversation(convId: string): void {
  currentConvId = convId;
  restoreConversation();
  
  // Clear attached items when switching
  if (mainWindow) {
    const attachBar = mainWindow.document.getElementById("zoteroai-attach-bar");
    if (attachBar) {
      while (attachBar.firstChild) attachBar.removeChild(attachBar.firstChild);
    }
  }
}

async function attachSelectedItems() {
  if (!mainWindow) return;
  const items = mainWindow.ZoteroPane.getSelectedItems() || [];
  if (items.length === 0) return;

  const attachBar = mainWindow.document.getElementById("zoteroai-attach-bar");
  if (!attachBar) return;

  items.forEach((item) => {
    // Create chip
    const chip = (mainWindow!.document as any).createXULElement("hbox");
    chip.className = "zoteroai-attach-chip";
    chip.setAttribute("data-id", item.id.toString());

    const label = (mainWindow!.document as any).createXULElement("label");
    label.setAttribute("value", item.getField("title") || "Untitled");
    chip.appendChild(label);

    const removeBtn = (mainWindow!.document as any).createXULElement(
      "toolbarbutton",
    );
    removeBtn.className = "zoteroai-chip-remove";
    removeBtn.setAttribute("tooltiptext", "Remove");
    removeBtn.addEventListener("command", () => {
      attachBar.removeChild(chip);
    });
    chip.appendChild(removeBtn);

    // Avoid duplicates
    let exists = false;
    for (let i = 0; i < attachBar.children.length; i++) {
      if (
        attachBar.children[i].getAttribute("data-id") === item.id.toString()
      ) {
        exists = true;
        break;
      }
    }
    if (!exists) {
      attachBar.appendChild(chip);
    }
  });
}

function handleInputKeyDown(e: KeyboardEvent) {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    handleSendClick();
  }
}

function normalizeToolArguments(rawArguments: unknown): {
  parsed: Record<string, any>;
  serialized: string;
} {
  const raw = typeof rawArguments === "string" ? rawArguments : "";

  try {
    const parsed = JSON.parse(raw || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { parsed: {}, serialized: "{}" };
    }
    return {
      parsed,
      serialized: JSON.stringify(parsed),
    };
  } catch (error: any) {
    safeLogError(
      error,
      `Invalid tool call arguments received. Falling back to empty object. Raw: ${raw}`,
    );
    return { parsed: {}, serialized: "{}" };
  }
}

async function handleSendClick() {
  if (!mainWindow) return;

  if (isStreamingResponse) {
    stopActiveResponse();
    return;
  }

  const textarea = mainWindow.document.getElementById(
    "zoteroai-textarea",
  ) as HTMLTextAreaElement;
  if (!textarea || !textarea.value.trim()) return;

  const text = textarea.value.trim();
  textarea.value = "";

  if (!renderer) return;

  // 1. Render and store user message
  renderer.renderUserMessage(text);
  conversationManager.addMessage(currentConvId, {
    role: "user",
    content: text,
  });

  // 2. Fetch context items
  const contextItems: any[] = [];
  const attachBar = mainWindow.document.getElementById("zoteroai-attach-bar");
  if (attachBar) {
    for (let i = 0; i < attachBar.children.length; i++) {
      const child = attachBar.children[i];
      const id = child.getAttribute("data-id");
      if (id) {
        try {
          const itemData = await getItemDetails(id);
          contextItems.push(itemData);
        } catch (e) {
          // Ignore errors parsing attached items
        }
      }
    }
  }

  // 3. Setup provider
  const prefsPrefix = config.prefsPrefix;
  const providerStr =
    (mainWindow.Zotero.Prefs.get(`${prefsPrefix}.provider`, true) as any) || "openai";
  const endpointStr =
    (mainWindow.Zotero.Prefs.get(`${prefsPrefix}.endpoint`, true) as string) ||
    "https://api.openai.com";
  const apiKeyStr =
    (mainWindow.Zotero.Prefs.get(`${prefsPrefix}.apiKey`, true) as string) || "";
  const modelStr =
    (mainWindow.Zotero.Prefs.get(`${prefsPrefix}.model`, true) as string) || "gpt-4o";
  const systemPromptStr =
    (mainWindow.Zotero.Prefs.get(`${prefsPrefix}.systemPrompt`, true) as string) ||
    "";

  const provider = createProvider(
    providerStr,
    endpointStr,
    apiKeyStr,
    modelStr,
  );

  activeAbortController = createAbortControllerSafe();
  isStreamingResponse = true;
  setSendButtonStreamingState(true);

  // Loading indicator removed

  const runChatCycle = async (iterations: number) => {
    if (isRequestAborted()) {
      return;
    }

    if (iterations >= 5) {
      renderer!.renderErrorMessage("Max tool recursion depth reached.");
      return;
    }

    const msgs = conversationManager.buildMessagesForLLM(
      currentConvId,
      systemPromptStr,
      contextItems,
    );
    const streamingMsg = renderer!.createStreamingAssistantMessage();
    activeStreamingMessage = streamingMsg;

    await provider.chat(msgs, zoteroTools, {
      onToken: (token) => {
        if (isRequestAborted()) {
          return;
        }
        streamingMsg.appendToken(token);
      },
      onToolCall: async (toolCall) => {
        if (isRequestAborted()) {
          return;
        }

        streamingMsg.finalize();
        activeStreamingMessage = null;

        const normalizedArgs = normalizeToolArguments(toolCall.arguments);

        // Add assistant message with tool call
        conversationManager.addMessage(currentConvId, {
          role: "assistant",
          content: "",
          toolCalls: [
            {
              ...toolCall,
              arguments: normalizedArgs.serialized,
            },
          ],
        });

        const tcUi = renderer!.renderToolCall(
          toolCall.name,
          normalizedArgs.serialized,
        );

        // Execute!
        const result = await executeTool(toolCall.name, normalizedArgs.parsed);
        const strResult =
          typeof result === "string" ? result : JSON.stringify(result);
        renderer!.renderToolResult(tcUi, strResult);

        // Add tool role result back to stack
        conversationManager.addMessage(currentConvId, {
          role: "tool",
          content: strResult,
          ...(toolCall.id ? { toolCallId: toolCall.id } : {}), // for anthropic
          ...(toolCall.name ? { toolCallName: toolCall.name } : {}), // for gemini
        } as any);

        if (isRequestAborted()) {
          return;
        }

        // Recurse
        await runChatCycle(iterations + 1);
      },
      onComplete: (fullMessage) => {
        activeStreamingMessage = null;

        if (!fullMessage.toolCalls || fullMessage.toolCalls.length === 0) {
          streamingMsg.finalize();
          conversationManager.addMessage(currentConvId, fullMessage);
        }
      },
      onError: (err) => {
        activeStreamingMessage = null;
        renderer!.renderErrorMessage(err.message);
      },
    }, activeAbortController?.signal);
  };

  try {
    await runChatCycle(0);
  } catch (e: any) {
    if (!isRequestAborted()) {
      renderer.renderErrorMessage(e.message);
    }
  } finally {
    activeStreamingMessage = null;
    activeAbortController = null;
    isStreamingResponse = false;
    setSendButtonStreamingState(false);
  }
}
