function getLibraryUriSegment(libraryId: unknown): string {
  const id = typeof libraryId === "number" ? libraryId : Number(libraryId);
  const userLibraryId = Zotero.Libraries?.userLibraryID;

  if (!Number.isFinite(id) || id <= 0) {
    return "library";
  }

  if (typeof userLibraryId === "number" && id === userLibraryId) {
    return "library";
  }

  return `groups/${id}`;
}

function makeSelectItemLink(item: any): string {
  if (!item?.key) return "";
  return `zotero://select/${getLibraryUriSegment(item.libraryID)}/items/${item.key}`;
}

function makeOpenPdfLink(item: any): string {
  if (!item?.key) return "";
  return `zotero://open-pdf/${getLibraryUriSegment(item.libraryID)}/items/${item.key}`;
}

function makePrimaryItemLink(item: any): string {
  const isPdfAttachment =
    typeof item?.isAttachment === "function" &&
    item.isAttachment() &&
    (item.attachmentContentType === "application/pdf" ||
      item.attachmentFilename?.toLowerCase?.().endsWith(".pdf"));

  return isPdfAttachment ? makeOpenPdfLink(item) : makeSelectItemLink(item);
}

function makeMarkdownLink(label: string, url: string): string {
  if (!url) return "";
  const safeLabel = (label || "Open item").replace(/\]/g, "\\]");
  return `[${safeLabel}](${url})`;
}

export async function searchLibrary(query: string): Promise<any[]> {
  const search = new Zotero.Search();
  search.addCondition("quicksearch-everything", "contains", query);

  const results = await search.search();
  if (!results || results.length === 0) return [];

  const items = await Zotero.Items.getAsync(results);

  const toArray = (value: any): any[] => (Array.isArray(value) ? value : value ? [value] : []);

  const formatAttachment = (att: any) => {
    const title = att.attachmentFilename || `Attachment ${att.id}`;
    const link = makePrimaryItemLink(att);
    return {
      id: att.id,
      key: att.key,
      filename: att.attachmentFilename,
      contentType: att.attachmentContentType,
      link,
      markdownLink: makeMarkdownLink(title, link),
    };
  };

  return Promise.all(
    items.map(async (item: any) => {
      const isAttachment = typeof item.isAttachment === "function" && item.isAttachment();

      let attachments: any[] = [];
      if (isAttachment) {
        attachments = [formatAttachment(item)];
      } else if (typeof item.getAttachments === "function") {
        const attachmentIds = item.getAttachments();
        if (attachmentIds && attachmentIds.length > 0) {
          const attachmentItems = await Zotero.Items.getAsync(attachmentIds);
          attachments = toArray(attachmentItems).map((att: any) => formatAttachment(att));
        }
      }

      const title = item.getField("title") || item.attachmentFilename || "";
      const itemLink = makePrimaryItemLink(item);
      return {
        id: item.id,
        key: item.key,
        title,
        date: item.getField("date"),
        creators: item
          .getCreators?.()
          ?.map((c: any) => `${c.firstName || ""} ${c.lastName || ""}`.trim()),
        abstract: item.getField("abstractNote"),
        itemLink,
        itemMarkdownLink: makeMarkdownLink(title || `Item ${item.id}`, itemLink),
        attachments: attachments,
      };
    }),
  );
}

export async function getItemDetails(id: number | string): Promise<any> {
  const itemId = typeof id === "string" ? parseInt(id, 10) : id;
  const item = await Zotero.Items.getAsync(itemId);
  if (!item) throw new Error(`Item ${id} not found.`);
  const itemJson = item.toJSON();
  const rawTitle = item.getField?.("title") || item.attachmentFilename || itemJson.title;
  const title = typeof rawTitle === "string" ? rawTitle : "";
  const itemLink = makePrimaryItemLink(item);
  return {
    ...itemJson,
    itemLink,
    itemMarkdownLink: makeMarkdownLink(title || `Item ${item.id}`, itemLink),
  };
}

export async function readAttachment(id: number | string): Promise<string> {
  const parentId = typeof id === "string" ? parseInt(id, 10) : id;
  const parentItem = await Zotero.Items.getAsync(parentId);
  if (!parentItem) throw new Error(`Item ${id} not found.`);

  const isAttachment =
    typeof parentItem.isAttachment === "function" && parentItem.isAttachment();

  let attachments: any[] = [];
  if (isAttachment) {
    attachments = [parentItem];
  } else {
    const attachmentIds = parentItem.getAttachments();
    if (!attachmentIds || attachmentIds.length === 0) {
      throw new Error(`Item ${id} has no attachments.`);
    }

    const resolved = await Zotero.Items.getAsync(attachmentIds);
    attachments = Array.isArray(resolved) ? resolved : [resolved];
  }

  // Prioritize PDF attachments
  const pdfAttachment = attachments.find(
    (a: any) =>
      a.attachmentContentType === "application/pdf" ||
      a.attachmentFilename?.endsWith(".pdf"),
  );
  const targetAttachment = pdfAttachment || attachments[0];

  // Check if we have indexed text in the database
  if (targetAttachment.attachmentText) {
    return targetAttachment.attachmentText;
  }

  // Attempt to read the file manually
  try {
    const filePath = await targetAttachment.getFilePathAsync();
    if (filePath) {
      const content = await Zotero.File.getContentsAsync(filePath);
      if (content) {
        // If it's a PDF, reading contents this way will return binary which is useless for LLM.
        // We should warn that we can't extract non-indexed PDF text.
        if (filePath.endsWith(".pdf")) {
          return "PDF text has not been indexed by Zotero. Tell the user they must index the PDF to read it.";
        }
        return content as string;
      }
    }
  } catch (e: any) {
    throw new Error(
      `Failed to read file contents for attachment ${targetAttachment.id}: ${e.message}`,
    );
  }

  throw new Error(`Could not extract text from attachment for Item ${id}.`);
}

export async function getItemNotes(id: number | string): Promise<any[]> {
  const parentId = typeof id === "string" ? parseInt(id, 10) : id;
  const item = await Zotero.Items.getAsync(parentId);
  if (!item) throw new Error(`Item ${id} not found.`);

  const isAttachment = typeof item.isAttachment === "function" && item.isAttachment();
  const sourceId = isAttachment ? (item as any).getSource?.() : null;
  const parentItem = sourceId ? await Zotero.Items.getAsync(sourceId) : item;

  if (!parentItem || typeof parentItem.getNotes !== "function") return [];

  const noteIds = parentItem.getNotes();
  if (!noteIds || noteIds.length === 0) return [];

  const notes = await Zotero.Items.getAsync(noteIds);
  return notes.map((note: any) => ({
    id: note.id,
    key: note.key,
    itemLink: makeSelectItemLink(note),
    itemMarkdownLink: makeMarkdownLink(`Note ${note.id}`, makeSelectItemLink(note)),
    note: note.getNote(),
  }));
}

function normalizeTagList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];

  const normalized = values
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter((value) => value.length > 0);

  return [...new Set(normalized)];
}

interface TaggingInput {
  id: number | string;
  domains: string[];
  methodologies: string[];
  themes: string[];
}

interface NormalizedTaggingInput {
  domains: string[];
  methodologies: string[];
  themes: string[];
  allTags: string[];
}

function normalizeTaggingInput(params: Omit<TaggingInput, "id">): NormalizedTaggingInput {
  const domains = normalizeTagList(params.domains);
  const methodologies = normalizeTagList(params.methodologies);
  const themes = normalizeTagList(params.themes);

  if (domains.length === 0 || methodologies.length === 0 || themes.length === 0) {
    throw new Error(
      "Tagging requires at least 1 domain, 1 methodology, and 1 theme tag.",
    );
  }

  const allTags = [...new Set([...domains, ...methodologies, ...themes])];
  if (allTags.length < 3 || allTags.length > 5) {
    throw new Error(
      `Exactly 3 to 5 total unique tags are required. Received ${allTags.length}.`,
    );
  }

  return {
    domains,
    methodologies,
    themes,
    allTags,
  };
}

async function applyTagsToUntaggedItem(
  item: any,
  itemId: number,
  categories: Omit<TaggingInput, "id">,
): Promise<any> {
  if (typeof item.isRegularItem === "function" && !item.isRegularItem()) {
    return {
      id: itemId,
      updated: false,
      reason: "Only regular library items can be tagged with this tool.",
    };
  }

  const existingTags = typeof item.getTags === "function" ? item.getTags() : [];
  if (Array.isArray(existingTags) && existingTags.length > 0) {
    return {
      id: itemId,
      updated: false,
      reason: "Item already has tags. This tool only tags currently untagged items.",
      existingTagCount: existingTags.length,
    };
  }

  const normalized = normalizeTaggingInput(categories);

  if (typeof item.setTags === "function") {
    item.setTags(normalized.allTags.map((tag) => ({ tag, type: 0 })));
  } else if (typeof item.addTag === "function") {
    normalized.allTags.forEach((tag) => item.addTag(tag));
  } else {
    throw new Error("Unable to tag item: no supported tag API found.");
  }

  if (typeof item.saveTx === "function") {
    await item.saveTx();
  } else if (typeof item.save === "function") {
    await item.save();
  }

  return {
    id: itemId,
    key: item.key,
    updated: true,
    tagCount: normalized.allTags.length,
    tags: normalized.allTags,
    itemLink: makeSelectItemLink(item),
    itemMarkdownLink: makeMarkdownLink(
      item.getField?.("title") || `Item ${itemId}`,
      makeSelectItemLink(item),
    ),
    categories: {
      domains: normalized.domains,
      methodologies: normalized.methodologies,
      themes: normalized.themes,
    },
  };
}

export async function tagUntaggedItem(params: TaggingInput): Promise<any> {
  const itemId = typeof params.id === "string" ? parseInt(params.id, 10) : params.id;
  const item = await Zotero.Items.getAsync(itemId);

  if (!item) {
    throw new Error(`Item ${params.id} not found.`);
  }

  return await applyTagsToUntaggedItem(item, itemId, {
    domains: params.domains,
    methodologies: params.methodologies,
    themes: params.themes,
  });
}

export async function listUntaggedItemsInCollection(params: {
  collectionId: number | string;
}): Promise<any> {
  const collectionId =
    typeof params.collectionId === "string"
      ? parseInt(params.collectionId, 10)
      : params.collectionId;
  const collection = await Zotero.Collections.getAsync(collectionId);

  if (!collection) {
    throw new Error(`Collection ${params.collectionId} not found.`);
  }

  const childItems = collection.getChildItems(false, false) || [];
  const regularItems = childItems.filter(
    (item: any) => typeof item.isRegularItem !== "function" || item.isRegularItem(),
  );

  const untaggedItems = regularItems.filter((item: any) => {
    const tags = typeof item.getTags === "function" ? item.getTags() : [];
    return !Array.isArray(tags) || tags.length === 0;
  });

  return {
    collectionId,
    totalRegularItems: regularItems.length,
    untaggedCount: untaggedItems.length,
    items: untaggedItems.map((item: any) => ({
      id: item.id,
      key: item.key,
      title: item.getField?.("title") || "",
      date: item.getField?.("date") || "",
      creators:
        item
          .getCreators?.()
          ?.map((c: any) => `${c.firstName || ""} ${c.lastName || ""}`.trim()) || [],
      abstract: item.getField?.("abstractNote") || "",
      itemLink: makeSelectItemLink(item),
      itemMarkdownLink: makeMarkdownLink(
        item.getField?.("title") || `Item ${item.id}`,
        makeSelectItemLink(item),
      ),
    })),
  };
}

export async function getCollectionIdsByName(params: {
  collectionName: string;
  exactMatch?: boolean;
}): Promise<any> {
  const rawName = typeof params.collectionName === "string" ? params.collectionName : "";
  const collectionName = rawName.trim();
  if (!collectionName) {
    throw new Error("'collectionName' is required.");
  }

  const exactMatch = params.exactMatch !== false;
  const libraries = Zotero.Libraries.getAll() || [];
  const allCollections: any[] = [];
  const collectionById = new Map<number, any>();

  for (const library of libraries) {
    const libraryCollections = Zotero.Collections.getByLibrary(library.libraryID, true) || [];
    for (const collection of libraryCollections) {
      allCollections.push(collection);
      collectionById.set(collection.id, collection);
    }
  }

  const query = collectionName.toLocaleLowerCase();
  const matches = allCollections.filter((collection: any) => {
    const name = (collection.name || "").toLocaleLowerCase();
    if (exactMatch) {
      return name === query;
    }
    return name.includes(query);
  });

  const buildCollectionPath = (collection: any): string => {
    const names: string[] = [];
    let current: any = collection;
    let guard = 0;

    while (current && guard < 50) {
      names.unshift(current.name || "");
      const parentId = current.parentID;
      if (!parentId) break;
      current = collectionById.get(parentId);
      guard += 1;
    }

    return names.join(" / ");
  };

  return {
    query: collectionName,
    exactMatch,
    matchCount: matches.length,
    matches: matches.map((collection: any) => ({
      collectionId: collection.id,
      collectionName: collection.name,
      libraryId: collection.libraryID,
      libraryName: Zotero.Libraries.getName(collection.libraryID),
      path: buildCollectionPath(collection),
    })),
  };
}

export async function bulkTagUntaggedItemsInCollection(params: {
  collectionId: number | string;
  items: TaggingInput[];
}): Promise<any> {
  const collectionId =
    typeof params.collectionId === "string"
      ? parseInt(params.collectionId, 10)
      : params.collectionId;
  const collection = await Zotero.Collections.getAsync(collectionId);

  if (!collection) {
    throw new Error(`Collection ${params.collectionId} not found.`);
  }

  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new Error("Bulk tagging requires a non-empty 'items' list.");
  }

  const maxBatchSize = 50;
  if (params.items.length > maxBatchSize) {
    throw new Error(
      `Bulk tagging supports at most ${maxBatchSize} items per request. Received ${params.items.length}.`,
    );
  }

  const childItems = collection.getChildItems(false, false) || [];
  const childRegularItems = childItems.filter(
    (item: any) => typeof item.isRegularItem !== "function" || item.isRegularItem(),
  );
  const childItemById = new Map<number, any>(
    childRegularItems.map((item: any) => [item.id, item]),
  );

  const results: any[] = [];
  let updatedCount = 0;

  for (const tagging of params.items) {
    const itemId = typeof tagging.id === "string" ? parseInt(tagging.id, 10) : tagging.id;
    const childItem = childItemById.get(itemId);

    if (!childItem) {
      results.push({
        id: itemId,
        updated: false,
        reason: "Item is not a regular child item of the specified collection.",
      });
      continue;
    }

    try {
      const result = await applyTagsToUntaggedItem(childItem, itemId, {
        domains: tagging.domains,
        methodologies: tagging.methodologies,
        themes: tagging.themes,
      });
      results.push(result);
      if (result.updated) {
        updatedCount += 1;
      }
    } catch (error: any) {
      results.push({
        id: itemId,
        updated: false,
        key: childItem.key,
        itemLink: makeSelectItemLink(childItem),
        itemMarkdownLink: makeMarkdownLink(
          childItem.getField?.("title") || `Item ${itemId}`,
          makeSelectItemLink(childItem),
        ),
        reason: error?.message || String(error),
      });
    }
  }

  return {
    collectionId,
    requestedCount: params.items.length,
    updatedCount,
    skippedCount: results.length - updatedCount,
    results,
  };
}
