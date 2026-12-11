"use client";

/**
 * The Runs list's facet filters, shown in the toolbar: who started a run (an
 * automation, a schedule, or you) and what ran (a pipeline, a step or a
 * Task). Each option carries its in-progress count and a dot when something
 * there needs you. Every option is a link, so the facets stay URL state.
 */

import CheckIcon from "@mui/icons-material/Check";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import {
  Box,
  Button,
  Divider,
  List,
  ListItemButton,
  ListSubheader,
  Popover,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import Link from "next/link";
import type { ReactNode } from "react";
import type { ProjectRunType } from "@scarn/core/pipeline-executions/project-runs/contracts/project-runs-contracts";
import { useMenu } from "@/components/common/use-menu";
import { useProjectPath } from "@/components/project-route-context";
import { KindIcon } from "./run-row-parts";
import type { RunsCounts } from "./runs-api";
import type { RunsNav } from "./runs-params";

const PANE_WIDTH = 300;
const LIST_MAX_HEIGHT = 420;

/** An automation as the filters list it; `scope` drives the hint. */
export type RunsAutomation = {
  id: string;
  label: string;
  scope: "project" | "workItem";
};

type Facet = { inProgress: number; needsYou: boolean };

const IDLE: Facet = { inProgress: 0, needsYou: false };

type Option = {
  value: string;
  label: string;
  hint?: string | undefined;
  icon?: ProjectRunType;
  facet: Facet;
};

type Group = { heading?: string; options: Option[] };

export type RunsFilterMenusProps = {
  nav: RunsNav;
  counts: RunsCounts | null;
  automations: readonly RunsAutomation[];
  /** The list URL with one facet set, or cleared when `undefined`. */
  facetHref: (facet: { by?: string; whatRan?: string }) => string;
};

export function RunsFilterMenus({
  nav,
  counts,
  automations,
  facetHref,
}: RunsFilterMenusProps) {
  const buildPath = useProjectPath();
  const startedBy = counts?.startedBy ?? [];
  const whatRan = counts?.whatRan ?? [];
  const facetOf = (entry: Facet | undefined): Facet => entry ?? IDLE;
  const manageLink = {
    label: "Pipelines & Automations →",
    href: buildPath("pipelines"),
  };

  const you = startedBy.find((entry) => entry.filter === "me");
  const scheduled = startedBy.find((entry) => entry.filter === "scheduled");
  const automationOptions: Option[] = [
    ...automations.map((automation) => ({
      value: automation.id,
      label: automation.label,
      hint: automation.scope === "project" ? "project" : "work item",
      facet: facetOf(startedBy.find((entry) => entry.filter === automation.id)),
    })),
    ...startedBy
      .filter(
        (entry) =>
          entry.filter !== "me" &&
          entry.filter !== "scheduled" &&
          !automations.some((automation) => automation.id === entry.filter),
      )
      .map((entry) => ({
        value: entry.filter,
        label: entry.label,
        facet: facetOf(entry),
      })),
  ];
  const startedByGroups: Group[] = [
    ...(automationOptions.length > 0
      ? [{ heading: "Automations", options: automationOptions }]
      : []),
    {
      options: [
        ...(scheduled
          ? [{ value: "scheduled", label: scheduled.label, facet: scheduled }]
          : []),
        ...(you ? [{ value: "me", label: "You", facet: you }] : []),
      ],
    },
  ];

  const ofKind = (kind: ProjectRunType): Option[] =>
    whatRan
      .filter((entry) => entry.whatRan.kind === kind)
      .map((entry) => ({
        value: entry.filter,
        label: entry.whatRan.name,
        icon: kind,
        facet: entry,
      }));
  const tasks = whatRan.find((entry) => entry.whatRan.kind === "task");
  const whatRanGroups: Group[] = [
    { heading: "Pipelines", options: ofKind("pipeline") },
    { heading: "Steps", options: ofKind("step") },
    {
      heading: "You asked",
      options: [
        { value: "task", label: "Tasks", icon: "task", facet: facetOf(tasks) },
      ],
    },
  ];

  return (
    <>
      <FacetMenu
        name="Started by"
        allLabel="Anyone"
        groups={startedByGroups}
        active={nav.by}
        hrefFor={(by) => facetHref({ by })}
        footer={manageLink}
      />
      <FacetMenu
        name="What ran"
        allLabel="Anything"
        groups={whatRanGroups}
        active={nav.whatRan}
        hrefFor={(value) => facetHref({ whatRan: value })}
        footer={manageLink}
      />
    </>
  );
}

function FacetMenu({
  name,
  allLabel,
  groups,
  active,
  hrefFor,
  footer,
}: {
  name: string;
  allLabel: string;
  groups: Group[];
  active: string | undefined;
  hrefFor: (value: string | undefined) => string;
  footer: { label: string; href: string };
}) {
  const menu = useMenu();
  const shown = groups.filter((group) => group.options.length > 0);
  const activeLabel =
    active === undefined
      ? undefined
      : (shown
          .flatMap((group) => group.options)
          .find((option) => option.value === active)?.label ?? "Selected");

  return (
    <>
      <Button
        size="small"
        color="inherit"
        endIcon={<ExpandMoreIcon />}
        aria-haspopup="dialog"
        aria-expanded={menu.open ? "true" : undefined}
        onClick={menu.onOpen}
        data-testid="runs-facet-menu"
        sx={{
          flexShrink: 0,
          whiteSpace: "nowrap",
          height: 32,
          px: 1.25,
          fontSize: 13,
          fontWeight: 400,
          border: 1,
          borderRadius: 1.5,
          borderColor: active === undefined ? "divider" : "primary.main",
          color: active === undefined ? "text.secondary" : "text.primary",
          backgroundColor: (theme) =>
            active === undefined
              ? "transparent"
              : alpha(theme.palette.primary.main, 0.08),
        }}
      >
        {activeLabel === undefined ? name : `${name}: ${activeLabel}`}
      </Button>
      <Popover
        open={menu.open}
        anchorEl={menu.anchorEl}
        onClose={menu.onClose}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "left" }}
      >
        <Box sx={{ width: PANE_WIDTH }}>
          <List
            dense
            aria-label={name}
            sx={{ py: 0.5, maxHeight: LIST_MAX_HEIGHT, overflowY: "auto" }}
          >
            <FacetOption
              option={{ value: "", label: allLabel, facet: IDLE }}
              active={active === undefined}
              href={hrefFor(undefined)}
              onClick={menu.onClose}
            />
            {shown.flatMap((group, index) => [
              group.heading === undefined ? (
                <Divider key={`divider-${String(index)}`} sx={{ my: 0.5 }} />
              ) : (
                <ListSubheader
                  key={`heading-${String(index)}`}
                  sx={{ lineHeight: "30px", fontSize: 12 }}
                >
                  {group.heading}
                </ListSubheader>
              ),
              ...group.options.map((option) => (
                <FacetOption
                  key={option.value}
                  option={option}
                  active={option.value === active}
                  href={hrefFor(option.value)}
                  onClick={menu.onClose}
                />
              )),
            ])}
          </List>
          <Divider />
          <Box
            component={Link}
            href={footer.href}
            onClick={menu.onClose}
            sx={{
              display: "block",
              px: 2,
              py: 1,
              fontSize: 12.5,
              color: "primary.main",
              textDecoration: "none",
              "&:hover": { textDecoration: "underline" },
            }}
          >
            {footer.label}
          </Box>
        </Box>
      </Popover>
    </>
  );
}

function FacetOption({
  option,
  active,
  href,
  onClick,
}: {
  option: Option;
  active: boolean;
  href: string;
  onClick: () => void;
}): ReactNode {
  const { label, hint, icon, facet } = option;
  return (
    <ListItemButton
      component={Link}
      href={href}
      selected={active}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      data-testid="runs-facet-option"
      sx={{ gap: 1, fontSize: 13.5 }}
    >
      <Box
        component="span"
        sx={{
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {icon ? <KindIcon kind={icon} /> : null}
        {label}
        {hint ? (
          <Box
            component="span"
            sx={{ color: "text.disabled", fontSize: 11.5, ml: 0.75 }}
          >
            {hint}
          </Box>
        ) : null}
      </Box>
      {facet.needsYou ? (
        <Box
          component="span"
          title="Something here needs you"
          data-testid="needs-you-dot"
          sx={{ color: "info.main", fontSize: 9 }}
        >
          ●
        </Box>
      ) : null}
      {facet.inProgress > 0 ? (
        <Box
          component="span"
          title={`${String(facet.inProgress)} in progress`}
          sx={{ color: "text.disabled", fontSize: 12 }}
        >
          {facet.inProgress}
        </Box>
      ) : null}
      {active ? (
        <CheckIcon fontSize="small" color="primary" sx={{ fontSize: 16 }} />
      ) : null}
    </ListItemButton>
  );
}
