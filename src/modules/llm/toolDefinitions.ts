export const zoteroTools = [
  {
    name: "search_library",
    description:
      "Search the Zotero library across all fields. Returns matching items with metadata plus direct links. Each item includes 'itemLink' (zotero:// URI) and 'itemMarkdownLink' (ready-to-render markdown). Attachments include 'link' and 'markdownLink'. Use these fields directly; do not construct links yourself.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The search query string.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_item_details",
    description:
      "Get full metadata details for a specific Zotero item by its ID. Response includes 'itemLink' and 'itemMarkdownLink' for direct opening.",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "number",
          description: "The numeric ID of the Zotero item.",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "read_attachment",
    description:
      "Read the full text content of a PDF or text attachment associated with a specific Zotero item.",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "number",
          description:
            "The numeric ID of the parent Zotero item to find attachments for.",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "get_item_notes",
    description:
      "Get all notes associated with a specific Zotero item. Each returned note includes 'itemLink' and 'itemMarkdownLink'.",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "number",
          description:
            "The numeric ID of the parent Zotero item to find notes for.",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "tag_untagged_item",
    description:
      "Apply 3 to 5 total tags to a regular Zotero item only if it currently has no tags. Tags must cover the article's main domain(s), methodology, and theme. Base tagging on item metadata abstract/title (and notes if needed), not full-text attachments. Result includes direct item link fields.",
    parameters: {
      type: "object",
      properties: {
        id: {
          type: "number",
          description: "The numeric ID of the Zotero item to tag.",
        },
        domains: {
          type: "array",
          items: { type: "string" },
          description: "1-2 concise tags for the article's primary domain(s).",
        },
        methodologies: {
          type: "array",
          items: { type: "string" },
          description: "At least 1 tag describing the study methodology.",
        },
        themes: {
          type: "array",
          items: { type: "string" },
          description: "At least 1 tag describing the central theme/topic.",
        },
      },
      required: ["id", "domains", "methodologies", "themes"],
    },
  },
  {
    name: "bulk_tag_untagged_items_in_collection",
    description:
      "Bulk tag untagged regular items in one specified collection. Each item must include 3-5 total tags across domain(s), methodology, and theme. Base tags on abstract/title metadata (and notes if needed), not full-text attachments. Per-item results include direct item link fields.",
    parameters: {
      type: "object",
      properties: {
        collectionId: {
          type: "number",
          description: "The numeric ID of the target Zotero collection.",
        },
        items: {
          type: "array",
          description:
            "Up to 50 item tagging plans for this collection. Each plan is item-specific.",
          items: {
            type: "object",
            properties: {
              id: {
                type: "number",
                description: "The numeric item ID within the specified collection.",
              },
              domains: {
                type: "array",
                items: { type: "string" },
                description: "1-2 concise tags for the article's primary domain(s).",
              },
              methodologies: {
                type: "array",
                items: { type: "string" },
                description: "At least 1 tag describing the study methodology.",
              },
              themes: {
                type: "array",
                items: { type: "string" },
                description: "At least 1 tag describing the central theme/topic.",
              },
            },
            required: ["id", "domains", "methodologies", "themes"],
          },
        },
      },
      required: ["collectionId", "items"],
    },
  },
  {
    name: "list_untagged_items_in_collection",
    description:
      "List regular items in one specified collection that currently have no tags, including metadata fields (such as abstract/title) for abstract-based tagging. Each item includes 'itemLink' and 'itemMarkdownLink'. Use this before bulk_tag_untagged_items_in_collection.",
    parameters: {
      type: "object",
      properties: {
        collectionId: {
          type: "number",
          description: "The numeric ID of the target Zotero collection.",
        },
      },
      required: ["collectionId"],
    },
  },
  {
    name: "get_collection_ids_by_name",
    description:
      "Resolve one or more numeric collection IDs from a human-readable collection name. Returns matches with library and path details for disambiguation.",
    parameters: {
      type: "object",
      properties: {
        collectionName: {
          type: "string",
          description: "The collection name to look up.",
        },
        exactMatch: {
          type: "boolean",
          description:
            "If true (default), match exact name case-insensitively; if false, allow partial contains matching.",
        },
      },
      required: ["collectionName"],
    },
  },
];
