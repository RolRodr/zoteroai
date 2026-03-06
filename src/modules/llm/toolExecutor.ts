import {
  searchLibrary,
  getItemDetails,
  readAttachment,
  getItemNotes,
  tagUntaggedItem,
  bulkTagUntaggedItemsInCollection,
  listUntaggedItemsInCollection,
  getCollectionIdsByName,
} from "../zoteroTools";

export async function executeTool(name: string, args: any): Promise<any> {
  try {
    switch (name) {
      case "search_library":
        return await searchLibrary(args.query);
      case "get_item_details":
        return await getItemDetails(args.id);
      case "read_attachment":
        return await readAttachment(args.id);
      case "get_item_notes":
        return await getItemNotes(args.id);
      case "tag_untagged_item":
        return await tagUntaggedItem(args);
      case "bulk_tag_untagged_items_in_collection":
        return await bulkTagUntaggedItemsInCollection(args);
      case "list_untagged_items_in_collection":
        return await listUntaggedItemsInCollection(args);
      case "get_collection_ids_by_name":
        return await getCollectionIdsByName(args);
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error: any) {
    return { error: error.message || String(error) };
  }
}
