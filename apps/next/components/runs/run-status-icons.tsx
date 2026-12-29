"use client";

/**
 * The 16px status icons for settled and needs-you runs: filled when the
 * run wants attention or finished cleanly, outlined otherwise. In-progress
 * statuses use `StatusGlyph` instead.
 */

import type { ProjectRunStatus } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";

export type RunStatusIconStatus = Extract<
  ProjectRunStatus,
  "needs-you" | "done" | "failed" | "ended" | "cancelled"
>;

export function RunStatusIcon({
  status,
  color,
  inkColor,
  size,
}: {
  status: RunStatusIconStatus;
  color: string;
  inkColor: string;
  size: number;
}) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 16 16",
    fill: "none",
    "aria-hidden": true,
  } as const;
  switch (status) {
    case "needs-you":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="7.25" fill={color} />
          <rect
            x="7.1"
            y="3.6"
            width="1.8"
            height="5.4"
            rx="0.9"
            fill={inkColor}
          />
          <circle cx="8" cy="11.5" r="1.05" fill={inkColor} />
        </svg>
      );
    case "done":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="7.25" fill={color} />
          <path
            d="M5 8.2l2 2 4-4.4"
            stroke={inkColor}
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "failed":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="7.25" fill={color} />
          <path
            d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8"
            stroke={inkColor}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      );
    case "ended":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="6.5" stroke={color} strokeWidth="1.5" />
          <rect x="5.5" y="5.5" width="5" height="5" rx="1" fill={color} />
        </svg>
      );
    case "cancelled":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="6.5" stroke={color} strokeWidth="1.5" />
          <path d="M4 12L12 4" stroke={color} strokeWidth="1.5" />
        </svg>
      );
  }
}
