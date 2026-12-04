import { Button } from "@fragno-private/design-system/controls/button";
import { Field } from "@fragno-private/design-system/controls/field";
import { FileInput } from "@fragno-private/design-system/controls/file-input";
import { Icon } from "@fragno-private/design-system/icon";
import { useEffect, useId, useRef, useState } from "react";

import type { UploadProgress } from "@fragno-dev/upload";

import { useBoundProp, type ComponentFn } from "@json-render/react";

import type { backofficeUiCatalog } from "../catalog";
import type { GeneratedUiUploadedFile } from "../generated-ui-upload";
import { useWorkflowUiInteractionHost } from "../workflow-interaction";

type UploadState = "idle" | "uploading" | "failed" | "complete";

const formattedBytes = (sizeBytes: number): string => {
  if (sizeBytes < 1_024) {
    return `${sizeBytes} B`;
  }
  if (sizeBytes < 1_048_576) {
    return `${(sizeBytes / 1_024).toFixed(1)} KB`;
  }
  return `${(sizeBytes / 1_048_576).toFixed(1)} MB`;
};

const acceptsFile = (file: File, acceptedTypes: readonly string[]): boolean =>
  acceptedTypes.some((acceptedType) => {
    if (acceptedType.startsWith(".")) {
      return file.name.toLowerCase().endsWith(acceptedType.toLowerCase());
    }
    if (acceptedType.endsWith("/*")) {
      return file.type.startsWith(acceptedType.slice(0, -1));
    }
    return file.type.toLowerCase() === acceptedType.toLowerCase();
  });

export const FileUpload: ComponentFn<typeof backofficeUiCatalog, "FileUpload"> = ({
  props,
  bindings,
}) => {
  const host = useWorkflowUiInteractionHost();
  const inputId = useId();
  const statusId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const retryFileRef = useRef<File | undefined>(undefined);
  const [value, setValue] = useBoundProp<GeneratedUiUploadedFile | null>(
    props.value,
    bindings?.value,
  );
  const [uploadState, setUploadState] = useState<UploadState>(value ? "complete" : "idle");
  const [progress, setProgress] = useState<UploadProgress>();
  const [error, setError] = useState<string>();
  const disabled = props.disabled || !host || !host.canEditInput();

  useEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    const validityMessage =
      uploadState === "uploading"
        ? "Wait for the file upload to finish."
        : uploadState === "failed"
          ? "Retry the failed file upload."
          : props.required && !value
            ? "Choose a file."
            : "";
    input.setCustomValidity(validityMessage);
  }, [props.required, uploadState, value]);

  const upload = async (file: File) => {
    if (!host || disabled) {
      return;
    }
    if (props.maxSizeBytes && file.size > props.maxSizeBytes) {
      setUploadState("failed");
      setError(`File exceeds the ${formattedBytes(props.maxSizeBytes)} limit.`);
      retryFileRef.current = undefined;
      return;
    }
    if (props.accept?.length && !acceptsFile(file, props.accept)) {
      setUploadState("failed");
      setError(`Choose one of these file types: ${props.accept.join(", ")}.`);
      retryFileRef.current = undefined;
      return;
    }

    retryFileRef.current = file;
    setUploadState("uploading");
    setProgress(undefined);
    setError(undefined);
    try {
      const reference = await host.uploadFile({
        scope: props.scope,
        file,
        replaces: value ?? null,
        bindingPath: bindings?.value,
        onProgress: setProgress,
      });
      setValue(reference);
      setUploadState("complete");
      retryFileRef.current = undefined;
    } catch (cause) {
      setUploadState("failed");
      setError(cause instanceof Error ? cause.message : "Could not upload this file.");
    }
  };

  const progressValue =
    progress && progress.totalBytes > 0
      ? Math.min(100, Math.round((progress.bytesUploaded / progress.totalBytes) * 100))
      : undefined;

  return (
    <Field
      density="compact"
      label={props.label}
      description={props.description}
      required={props.required === true}
    >
      {/* The card below is the visible picker; the native input stays reachable for labels. */}
      <div className="sr-only">
        <FileInput
          ref={inputRef}
          id={inputId}
          accept={props.accept?.join(",")}
          disabled={disabled || uploadState === "uploading"}
          aria-describedby={statusId}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) {
              void upload(file);
            }
          }}
        />
      </div>

      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100 shadow-[0_1px_0_rgba(0,0,0,0.04)]">
        <div className="flex min-w-0 items-center gap-space-100">
          <div className="flex size-9 shrink-0 items-center justify-center bg-[var(--bo-panel)] text-[var(--bo-muted)] shadow-[inset_0_0_0_1px_var(--bo-border)]">
            {uploadState === "complete" ? (
              <Icon name="check" className="size-4" />
            ) : (
              <Icon name="upload" className="size-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-[var(--bo-foreground)]">
              {value?.filename ?? retryFileRef.current?.name ?? "No file selected"}
            </p>
            <p className="mt-space-025 text-[10px] text-[var(--bo-muted-2)] tabular-nums">
              {uploadState === "uploading"
                ? progressValue === undefined
                  ? "Uploading…"
                  : `Uploading · ${progressValue}%`
                : value
                  ? `${formattedBytes(value.sizeBytes)} · Uploaded`
                  : "Uploads into the workspace."}
            </p>
          </div>
          <label
            htmlFor={inputId}
            aria-disabled={disabled || uploadState === "uploading"}
            className="inline-flex min-h-10 cursor-pointer items-center justify-center gap-space-050 border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 text-[10px] font-semibold text-[var(--bo-foreground)] transition-[background-color,scale,opacity] duration-150 hover:bg-[var(--bo-panel-2)] active:scale-[0.96] aria-disabled:pointer-events-none aria-disabled:opacity-45"
          >
            {value ? "Replace" : "Choose file"}
          </label>
        </div>

        {uploadState === "uploading" ? (
          <progress
            max={100}
            value={progressValue}
            className="mt-space-100 h-1.5 w-full accent-[var(--bo-accent)]"
          />
        ) : null}

        {uploadState === "failed" && error ? (
          <div className="mt-space-100 flex items-start justify-between gap-space-100 border-t border-[color:var(--bo-border)] pt-space-100">
            <p role="alert" className="text-[10px] leading-4 text-[var(--bo-failed)]">
              {error}
            </p>
            {retryFileRef.current ? (
              <Button
                variant="ghost"
                disabled={disabled}
                onClick={() => {
                  const file = retryFileRef.current;
                  if (file) {
                    void upload(file);
                  }
                }}
                className="shrink-0"
              >
                <Icon name="refresh-cw" className="size-3" /> Retry
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <p id={statusId} aria-live="polite" className="sr-only">
        {uploadState === "uploading"
          ? "Uploading file."
          : uploadState === "complete" && value
            ? `${value.filename} uploaded.`
            : uploadState === "failed"
              ? error
              : "No file selected."}
      </p>
      {!host ? (
        <p className="mt-space-050 text-[10px] leading-4 text-[var(--bo-muted-2)]">
          File uploads are unavailable in this generated interface.
        </p>
      ) : null}
    </Field>
  );
};
