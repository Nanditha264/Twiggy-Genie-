/**
 * Canonical MCP tool names required by the Twiggy Genie assignment specification.
 * Tool implementations belong to Phase 7.
 */
export const REQUIRED_MCP_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

export type McpToolName = (typeof REQUIRED_MCP_TOOLS)[number];
