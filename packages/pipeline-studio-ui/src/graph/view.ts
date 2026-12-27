/**
 * The `./view` entry: the shared pipeline graph component and what a host
 * needs to decorate it. Separate from `"."` because it pulls in React and
 * the React Flow runtime, which `"."`'s server-side consumers must not.
 */
export { PipelineGraphView } from "./PipelineGraphView";
export { AutomationRoundView } from "./AutomationRoundView";
export { RoundEdge, ROUND_EDGE_COLOR, ROUND_EDGE_DASH } from "./RoundEdge";
export {
  EMPTY_EDGE_DECORATION,
  EMPTY_NODE_DECORATION,
  decorateEdgeWithIssues,
  decorateNodeWithIssues,
  type DecorateEdge,
  type CardFooter,
  type CardFooterItem,
  type DecorateNode,
  type EdgeDecoration,
  type NodeBadge,
  type NodeDecoration,
} from "./graph-decoration";
export {
  CONNECTOR_MARKS,
  connectorLabel,
  connectorMark,
  type ConnectorMark,
} from "./connector-marks";
export {
  CATALOG_CONNECTOR_LOOKUP,
  MAX_FOOTER_MARKS,
  footerFromStepSummary,
  nodeFooterLookup,
  stepSummariesFromCatalog,
  type ConnectorLookup,
} from "./step-footer";
export type { GraphIconName } from "./graph-icons";
export { CARD_FOOTER_HEIGHT } from "./studio-graph-visuals";
export { palette as graphPalette } from "./graph-palette";
