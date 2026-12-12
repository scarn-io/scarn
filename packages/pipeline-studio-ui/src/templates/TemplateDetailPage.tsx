import { useEffect, useMemo, useState } from "react";
import { PipelineGraphView } from "../graph/PipelineGraphView";
import { LIBRARY_PATH, pipelinePath } from "../router";
import { Link, navigate } from "../router-react";
import type { StudioTheme } from "../theme";
import { Markdown } from "./MarkdownView";
import {
  formatEntryKind,
  formatSetupLabel,
  formatStepCount,
} from "./template-card-labels";
import {
  buildTemplateGraph,
  useSuccessMessage,
  useTarget,
} from "./template-detail-model";
import {
  fetchTemplate,
  postUseTemplate,
  type TemplateDetail,
  type UseTemplateResult,
} from "./templates-api";
import { TemplateStepDetails } from "./TemplateStepDetails";
import { showUseToast } from "./use-toast-store";
import { UseTemplateDialog } from "./UseTemplateDialog";

type DetailState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "error"; message: string }
  | { status: "ok"; template: TemplateDetail };

/**
 * Loads the library entry, and reloads it whenever `refreshToken` changes so its
 * conflicts follow the builder directory. A reload keeps the page on screen.
 */
function useTemplateDetail(
  templateKey: string,
  refreshToken: string | null,
): DetailState {
  const [state, setState] = useState<DetailState>({ status: "loading" });

  useEffect(() => {
    setState({ status: "loading" });
  }, [templateKey]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const template = await fetchTemplate(templateKey, controller.signal);
        setState(
          template ? { status: "ok", template } : { status: "notFound" },
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [templateKey, refreshToken]);

  return state;
}

/** A refused Use: the server's message, plus the keys it found taken. */
type UseError = { message: string; takenKeys: string[] };

function useErrorFrom(
  result: Exclude<UseTemplateResult, { status: "ok" }>,
): UseError {
  return {
    message: result.error,
    takenKeys: result.status === "keysTaken" ? result.takenKeys : [],
  };
}

function TemplateSideCard({
  template,
  submitting,
  error,
  onUse,
}: {
  template: TemplateDetail;
  submitting: boolean;
  error: UseError | null;
  onUse: () => void;
}) {
  const target = useTarget(template);
  return (
    <aside className="studio-template-side">
      <h1 className="studio-template-side-name">{template.name}</h1>
      <p className="studio-template-side-summary">{template.pitch}</p>
      {template.tags.length > 0 ? (
        <ul className="studio-template-tags">
          {template.tags.map((tag) => (
            <li key={tag}>{tag}</li>
          ))}
        </ul>
      ) : null}
      <dl className="studio-template-facts">
        <dt>Kind</dt>
        <dd>{formatEntryKind(template)}</dd>
        <dt>Setup</dt>
        <dd>{formatSetupLabel(template.parameters)}</dd>
        <dt>Steps</dt>
        <dd>{formatStepCount(template)}</dd>
        <dt>Writes</dt>
        <dd>
          <code>{target.file}</code>
          {target.renamed ? (
            <span className="studio-template-renamed">
              {` "${template.entry.key}" or its step keys are taken, so the ${template.entry.kind} is named "${target.entryKey}".`}
            </span>
          ) : null}
        </dd>
      </dl>
      <button
        type="button"
        className="studio-button studio-button-primary studio-template-use"
        disabled={submitting}
        onClick={onUse}
      >
        {submitting ? "Writing…" : "Use"}
      </button>
      {error ? (
        <div className="studio-template-use-error" role="alert">
          <p>{error.message}</p>
          {error.takenKeys.length > 0 ? (
            <ul>
              {error.takenKeys.map((key) => (
                <li key={key}>
                  <code>{key}</code>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

function TemplateDetailView({
  template,
  theme,
}: {
  template: TemplateDetail;
  theme: StudioTheme;
}) {
  const graph = useMemo(() => buildTemplateGraph(template), [template]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cardError, setCardError] = useState<UseError | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const selectedNode =
    graph.nodes.find((node) => node.id === selectedNodeId) ?? null;
  const target = useTarget(template);

  const submit = async (body: {
    baseKey?: string;
    options: Record<string, unknown>;
  }) => {
    setSubmitting(true);
    setCardError(null);
    setDialogError(null);
    let result: UseTemplateResult;
    try {
      result = await postUseTemplate(template.key, body);
    } catch (error) {
      result = {
        status: "error",
        httpStatus: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    setSubmitting(false);
    if (result.status === "ok") {
      showUseToast(useSuccessMessage(result));
      if (result.entry.kind === "pipeline") {
        navigate(pipelinePath(result.entry.key), { replace: true });
      }
      return;
    }
    if (result.status === "invalidOptions" || result.status === "keysTaken") {
      setDialogError(result.error);
      return;
    }
    setDialogOpen(false);
    setCardError(useErrorFrom(result));
  };

  const onUse = () => {
    setDialogError(null);
    setDialogOpen(true);
  };

  return (
    <div className="studio-template-detail">
      <p className="studio-template-breadcrumb">
        <Link href={LIBRARY_PATH}>← All library entries</Link>
      </p>
      <div className="studio-template-preview">
        <div className="studio-template-graph">
          {graph.nodes.length > 0 ? (
            <PipelineGraphView
              key={`template:${template.key}`}
              nodes={graph.nodes}
              edges={graph.edges}
              colorMode={theme}
              onSelectNode={setSelectedNodeId}
              onDeselect={() => {
                setSelectedNodeId(null);
              }}
              refitKey={selectedNode ? "panel" : "full"}
            />
          ) : (
            <p className="studio-status">No steps to preview.</p>
          )}
        </div>
        {selectedNode ? (
          <aside className="studio-template-step-panel">
            <TemplateStepDetails
              node={selectedNode}
              steps={template.preview.steps}
              entryKind={template.entry.kind}
              onClose={() => {
                setSelectedNodeId(null);
              }}
            />
          </aside>
        ) : null}
      </div>
      {template.preview.errors.length > 0 ? (
        <ul className="studio-template-preview-errors" role="alert">
          {template.preview.errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}
      <div className="studio-template-body">
        <TemplateSideCard
          template={template}
          submitting={submitting && !dialogOpen}
          error={cardError}
          onUse={onUse}
        />
        <Markdown
          source={template.descriptionMarkdown}
          className="studio-markdown studio-template-description"
        />
      </div>
      {dialogOpen ? (
        <UseTemplateDialog
          templateName={template.name}
          parameters={template.parameters}
          defaultBaseKey={target.entryKey}
          submitting={submitting}
          error={dialogError}
          onSubmit={(body) => {
            void submit(body);
          }}
          onCancel={() => {
            setDialogOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * `/library/:key`: a read-only preview graph (steps no graph runs shown
 * as dashed, detached nodes), a sticky side card with the Use button, and the entry's
 * written description. `refreshToken` is the live snapshot's timestamp, so
 * the conflicts follow the builder directory.
 */
export function TemplateDetailPage({
  templateKey,
  refreshToken,
  theme,
}: {
  templateKey: string;
  refreshToken: string | null;
  theme: StudioTheme;
}) {
  const state = useTemplateDetail(templateKey, refreshToken);

  if (state.status === "loading") {
    return <p className="studio-status">Loading…</p>;
  }
  if (state.status === "notFound") {
    return (
      <p className="studio-status">
        {`No library entry "${templateKey}". `}
        <Link href={LIBRARY_PATH}>See all library entries</Link>.
      </p>
    );
  }
  if (state.status === "error") {
    return <p className="studio-status studio-status-error">{state.message}</p>;
  }
  return (
    <TemplateDetailView
      key={state.template.key}
      template={state.template}
      theme={theme}
    />
  );
}
