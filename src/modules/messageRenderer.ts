import { marked } from "marked";
import { safeLogError } from "../utils/logger";

export class MessageRenderer {
  private doc: Document;
  private container: HTMLElement;

  constructor(doc: Document, container: HTMLElement) {
    this.doc = doc;
    this.container = container;
    
    // Configure marked options for better rendering
    marked.setOptions({
      breaks: true,
      gfm: true,
    });

    this.bindLinkClickHandler();
  }

  private bindLinkClickHandler() {
    this.container.addEventListener("click", (event: Event) => {
      const target = event.target as Element | null;
      if (!target) return;

      const link = target.closest("a") as HTMLAnchorElement | null;
      if (!link) return;

      const href =
        link.getAttribute("data-zotero-href") ||
        link.getAttribute("href") ||
        "";
      if (!href) return;

      event.preventDefault();
      this.openLink(href);
    });
  }

  private openLink(href: string) {
    try {
      if (href.startsWith("zotero://")) {
        const view = this.doc.defaultView as any;
        const zoteroPane = view?.ZoteroPane || (Zotero as any).getActiveZoteroPane?.();
        if (zoteroPane?.loadURI) {
          zoteroPane.loadURI(href);
          return;
        }
      }

      const launchURL = (Zotero as any).launchURL;
      if (typeof launchURL === "function") {
        launchURL(href);
        return;
      }

      const view = this.doc.defaultView as any;
      if (view?.open) {
        view.open(href, "_blank");
        return;
      }
    } catch (error) {
      safeLogError(error, "Failed to open link");
    }
  }

  renderUserMessage(text: string) {
    const bubble = (this.doc as any).createXULElement("vbox");
    bubble.className = "zoteroai-msg zoteroai-msg-user";

    const label = (this.doc as any).createXULElement("description");
    label.textContent = text;
    bubble.appendChild(label);

    this.container.appendChild(bubble);
    this.scrollToBottom();
  }

  renderAssistantMessage(text: string) {
    const bubble = (this.doc as any).createXULElement("vbox");
    bubble.className = "zoteroai-msg zoteroai-msg-assistant";

    const htmlDiv = this.doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    );
    try {
      htmlDiv.innerHTML = this.parseMarkdown(text);
    } catch (error) {
      // Fallback to plain text if innerHTML fails
      htmlDiv.textContent = text;
      safeLogError(error, "Failed to render assistant message");
    }
    bubble.appendChild(htmlDiv);

    this.container.appendChild(bubble);
    this.scrollToBottom();
  }

  renderToolCall(name: string, args: string) {
    const details = this.doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "details",
    );
    details.className = "zoteroai-msg-tool";

    const summary = this.doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "summary",
    );
    summary.textContent = `🛠 Running tool: ${name}`;
    details.appendChild(summary);

    const pre = this.doc.createElementNS("http://www.w3.org/1999/xhtml", "pre");
    pre.textContent = args;
    details.appendChild(pre);

    this.container.appendChild(details);
    this.scrollToBottom();
    return details;
  }

  renderToolResult(toolContainer: any, result: string) {
    const resultPre = this.doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "pre",
    );
    resultPre.className = "zoteroai-tool-result";
    resultPre.textContent =
      result.length > 500
        ? result.substring(0, 500) + "...(truncated)"
        : result;
    toolContainer.appendChild(resultPre);
    this.scrollToBottom();
  }

  createStreamingAssistantMessage() {
    const bubble = (this.doc as any).createXULElement("vbox");
    bubble.className = "zoteroai-msg zoteroai-msg-assistant";
    this.container.appendChild(bubble);
    this.scrollToBottom();

    let fullText = "";
    let renderTimer: number | null = null;
    let isFinalized = false;

    const streamingDiv = this.doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    );
    bubble.appendChild(streamingDiv);

    const renderStreamingState = () => {
      renderTimer = null;
      if (isFinalized) return;
      streamingDiv.textContent = fullText;
      const cursor = this.doc.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "span",
      );
      cursor.className = "zoteroai-cursor";
      streamingDiv.appendChild(cursor);
      this.scrollToBottom();
    };

    const scheduleStreamingRender = () => {
      if (renderTimer !== null || isFinalized) return;
      if (!this.doc.defaultView) {
        renderStreamingState();
        return;
      }
      renderTimer = this.doc.defaultView.setTimeout(renderStreamingState, 50);
    };

    return {
      appendToken: (token: string) => {
        if (isFinalized) return;
        fullText += token;
        scheduleStreamingRender();
      },
      finalize: () => {
        if (isFinalized) return;
        isFinalized = true;
        if (renderTimer !== null && this.doc.defaultView) {
          this.doc.defaultView.clearTimeout(renderTimer);
          renderTimer = null;
        }

        const htmlDiv = this.doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "div",
        );
        try {
          htmlDiv.innerHTML = this.parseMarkdown(fullText);
        } catch (error) {
          // Fallback to plain text if innerHTML fails
          htmlDiv.textContent = fullText;
          safeLogError(error, "Failed to finalize streaming message");
        }

        while (bubble.firstChild) {
          bubble.removeChild(bubble.firstChild);
        }
        bubble.appendChild(htmlDiv);
        this.scrollToBottom();
      },
    };
  }

  renderErrorMessage(err: string) {
    const bubble = (this.doc as any).createXULElement("vbox");
    bubble.className = "zoteroai-msg zoteroai-msg-error";

    const label = (this.doc as any).createXULElement("description");
    label.textContent = `Error: ${err}`;
    bubble.appendChild(label);

    this.container.appendChild(bubble);
    this.scrollToBottom();
  }

  private parseMarkdown(text: string): string {
    try {
      // Use marked library for proper markdown parsing
      const html = marked.parse(text, { async: false }) as string;
      const linkSafeHtml = this.preserveZoteroLinks(html);
      // Sanitize the HTML to remove any invalid characters for XUL context
      return this.sanitizeHTML(linkSafeHtml);
    } catch (error) {
      // Fallback to escaped plain text if parsing fails
      return this.sanitizeHTML(text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\n/g, "<br/>"));
    }
  }

  private preserveZoteroLinks(html: string): string {
    return html.replace(
      /href=("|')zotero:\/\/([^"']+)\1/gi,
      (_match, quote, uriPart) => {
        const fullUri = `zotero://${uriPart}`;
        const escapedUri = fullUri
          .replace(/&/g, "&amp;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        return `href="#" data-zotero-href=${quote}${escapedUri}${quote}`;
      },
    );
  }

  private sanitizeHTML(html: string): string {
    // Remove or replace invalid XML/XUL characters
    // Remove control characters except tab, newline, and carriage return
    return html.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  }

  private scrollToBottom() {
    this.container.scrollTop = this.container.scrollHeight;
  }

  clear() {
    while (this.container.firstChild) {
      this.container.removeChild(this.container.firstChild);
    }
  }
}
