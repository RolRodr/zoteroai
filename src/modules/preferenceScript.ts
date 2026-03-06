import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { createProvider } from "./llm/providerFactory";

export async function registerPrefsScripts(_window: Window) {
  if (!addon.data.prefs) {
    addon.data.prefs = {
      window: _window,
      columns: [],
      rows: [],
    };
  } else {
    addon.data.prefs.window = _window;
  }

  bindPrefEvents();
}

function bindPrefEvents() {
  const window_ = addon.data.prefs!.window;
  const providerSelect = window_.document?.querySelector(
    `#zotero-prefpane-${config.addonRef}-provider`,
  ) as any;
  const endpointInput = window_.document?.querySelector(
    `#zotero-prefpane-${config.addonRef}-endpoint`,
  ) as HTMLInputElement;
  const apiKeyInput = window_.document?.querySelector(
    `#zotero-prefpane-${config.addonRef}-apiKey`,
  ) as HTMLInputElement;
  const modelInput = window_.document?.querySelector(
    `#zotero-prefpane-${config.addonRef}-model`,
  ) as HTMLInputElement;

  if (providerSelect) {
    providerSelect.addEventListener("command", (e: Event) => {
      const provider = (e.target as any).value;
      if (provider === "openai") {
        if (!endpointInput.value)
          endpointInput.value = "https://api.openai.com";
        if (!modelInput.value) modelInput.value = "gpt-4o";
      } else if (provider === "anthropic") {
        if (!endpointInput.value)
          endpointInput.value = "https://api.anthropic.com";
        if (!modelInput.value) modelInput.value = "claude-3-opus-20240229";
      } else if (provider === "gemini") {
        if (!endpointInput.value)
          endpointInput.value = "https://generativelanguage.googleapis.com";
        if (!modelInput.value) modelInput.value = "gemini-1.5-pro-latest";
      }
    });
  }

  const testBtn = window_.document?.querySelector(
    `#zotero-prefpane-${config.addonRef}-testConnection`,
  );
  const testResult = window_.document?.querySelector(
    `#zotero-prefpane-${config.addonRef}-testResult`,
  ) as HTMLElement;

  if (testBtn) {
    testBtn.addEventListener("command", async () => {
      // Retrieve values directly from the UI fields, as they may not be saved yet
      // when the user is still interacting with the preference pane or before a field loses focus.
      const providerStr = (providerSelect?.value ||
        window_.Zotero.Prefs.get(`${config.prefsPrefix}.provider`) ||
        "openai") as any;
      const endpointStr = (endpointInput?.value ||
        window_.Zotero.Prefs.get(`${config.prefsPrefix}.endpoint`) ||
        "https://api.openai.com") as string;
      const apiKeyStr = (apiKeyInput?.value ||
        window_.Zotero.Prefs.get(`${config.prefsPrefix}.apiKey`) ||
        "") as string;
      const modelStr = (modelInput?.value ||
        window_.Zotero.Prefs.get(`${config.prefsPrefix}.model`) ||
        "gpt-4o") as string;

      if (testResult) {
        testResult.textContent = "Testing...";
        testResult.style.color = "unset";
      }

      try {
        const provider = createProvider(
          providerStr,
          endpointStr,
          apiKeyStr,
          modelStr,
        );
        await provider.validateConnection();
        if (testResult) {
          testResult.textContent = "Connection Successful!";
          testResult.style.color = "green";
        }
      } catch (e: any) {
        if (testResult) {
          testResult.textContent = "Error: " + e.message;
          testResult.style.color = "red";
        }
      }
    });
  }
}
