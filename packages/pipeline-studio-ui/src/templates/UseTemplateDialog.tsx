import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  baseKeyError,
  builderFile,
  initialParameterValues,
  missingRequiredParameters,
  optionsToSubmit,
} from "./template-detail-model";
import type { TemplateParameter } from "./templates-api";

/**
 * The form a Use opens: the library entry's options and the base key every
 * key it writes is named from. Option fields start blank, showing an
 * example; a field left blank keeps the entry's default. A blank base key
 * takes `defaultBaseKey` (the entry's own, or its next free `-N`). Submit is
 * enabled as soon as every required option has a value. `error` is the
 * server's refusal of the last submit.
 */
export function UseTemplateDialog({
  templateName,
  parameters,
  defaultBaseKey,
  submitting,
  error,
  onSubmit,
  onCancel,
}: {
  templateName: string;
  parameters: readonly TemplateParameter[];
  defaultBaseKey: string;
  submitting: boolean;
  error: string | null;
  onSubmit: (body: {
    baseKey?: string;
    options: Record<string, unknown>;
  }) => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState(() =>
    initialParameterValues(parameters),
  );
  const [baseKey, setBaseKey] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const missing = missingRequiredParameters(parameters, values);
  const keyError = baseKeyError(baseKey);
  const pickedBaseKey = baseKey.trim();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const shownError = localError ?? error;

  return (
    <dialog
      ref={dialogRef}
      className="studio-dialog"
      aria-labelledby="studio-use-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting) onCancel();
      }}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          if (missing.length > 0 || keyError !== null || submitting) return;
          const options = optionsToSubmit(parameters, values);
          if (!options.ok) {
            setLocalError(options.error);
            return;
          }
          setLocalError(null);
          onSubmit({
            ...(pickedBaseKey !== "" ? { baseKey: pickedBaseKey } : {}),
            options: options.options,
          });
        }}
      >
        <h2 id="studio-use-dialog-title" className="studio-dialog-title">
          {`Use ${templateName}`}
        </h2>
        <p className="studio-dialog-target">
          Writes <code>{builderFile(pickedBaseKey || defaultBaseKey)}</code>
        </p>
        <div className="studio-dialog-field">
          <label htmlFor="studio-base-key">
            Base key
            <span className="studio-dialog-optional"> (optional)</span>
          </label>
          <p className="studio-dialog-help">
            Names the file, the pipeline or automation, and every step
            (&lt;base key&gt;-&lt;step&gt;).
          </p>
          <input
            id="studio-base-key"
            name="baseKey"
            type="text"
            value={baseKey}
            placeholder={defaultBaseKey}
            disabled={submitting}
            onChange={(event) => {
              setBaseKey(event.target.value);
            }}
          />
          {keyError ? <p className="studio-dialog-help">{keyError}</p> : null}
        </div>
        {parameters.map((param) => {
          const id = `studio-param-${param.key}`;
          const common = {
            id,
            name: param.key,
            value: values[param.key] ?? "",
            placeholder: param.placeholder ?? undefined,
            required: param.required,
            disabled: submitting,
            onChange: (
              event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
            ) => {
              const { value } = event.target;
              setValues((previous) => ({ ...previous, [param.key]: value }));
            },
          };
          return (
            <div key={param.key} className="studio-dialog-field">
              <label htmlFor={id}>
                {param.label}
                {param.type === "json" ? " (JSON)" : null}
                {param.required ? null : (
                  <span className="studio-dialog-optional"> (optional)</span>
                )}
              </label>
              {param.description ? (
                <p className="studio-dialog-help">{param.description}</p>
              ) : null}
              {param.type === "text" ? (
                <input type="text" {...common} />
              ) : (
                <textarea rows={param.type === "json" ? 2 : 4} {...common} />
              )}
            </div>
          );
        })}
        {shownError ? (
          <p className="studio-status-error studio-dialog-error" role="alert">
            {shownError}
          </p>
        ) : null}
        <div className="studio-dialog-actions">
          <button
            type="button"
            className="studio-button"
            disabled={submitting}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="studio-button studio-button-primary"
            disabled={submitting || missing.length > 0 || keyError !== null}
          >
            {submitting ? "Writing…" : "Use"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
