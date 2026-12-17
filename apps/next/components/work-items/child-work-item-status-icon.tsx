import BlockIcon from "@mui/icons-material/Block";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import { Box, Tooltip, type SvgIconProps } from "@mui/material";
import type { ChildWorkItemStatus } from "@scarn/api/frontend-contracts";
import { StatusGlyph } from "@/components/common/status-glyph";

/**
 * How each child work item status reads: its group label and the palette
 * colour its icon and progress bar segment share. The colours follow the
 * status vocabulary: closed is green; a person's move and live work are amber.
 */
export const CHILD_WORK_ITEM_STATUS_DISPLAY: Record<
  ChildWorkItemStatus,
  {
    label: string;
    color: string;
    Icon: ((props: SvgIconProps) => React.ReactNode) | null;
  }
> = {
  needs_person: {
    label: "Needs a person",
    color: "warning.main",
    Icon: null,
  },
  running: { label: "Running", color: "warning.main", Icon: null },
  ready: { label: "Ready", color: "info.main", Icon: RadioButtonUncheckedIcon },
  blocked: { label: "Blocked", color: "text.disabled", Icon: BlockIcon },
  closed: { label: "Closed", color: "success.main", Icon: CheckCircleIcon },
};

/** A child work item's status as a small coloured icon with its label as tooltip. */
export function ChildWorkItemStatusIcon({
  status,
  size = 16,
}: {
  status: ChildWorkItemStatus;
  size?: number;
}) {
  const { label, color, Icon } = CHILD_WORK_ITEM_STATUS_DISPLAY[status];
  return (
    <Tooltip title={label}>
      <Box
        component="span"
        role="img"
        aria-label={label}
        data-status={status}
        sx={{ display: "inline-flex", flexShrink: 0, color }}
      >
        {Icon ? (
          <Icon sx={{ fontSize: size }} />
        ) : (
          <StatusGlyph
            kind={status === "running" ? "inProgress" : "waitingOnPerson"}
            size={size}
          />
        )}
      </Box>
    </Tooltip>
  );
}
