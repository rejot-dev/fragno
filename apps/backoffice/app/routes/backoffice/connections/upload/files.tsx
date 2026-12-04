import type { LofiSqliteClient } from "@fragno-dev/lofi/sqlite";
import { ClientOnly } from "@fragno-private/design-system/client-only";
import { Button, ButtonLink } from "@fragno-private/design-system/controls/button";
import { Input } from "@fragno-private/design-system/controls/input";
import { BackofficeDownloadState } from "@fragno-private/design-system/feedback/download-state";
import { formatBytes } from "@fragno-private/design-system/forms/units";
import { Icon } from "@fragno-private/design-system/icon";
import {
  Suspense,
  use,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  Form,
  Link,
  useActionData,
  useLoaderData,
  useNavigation,
  useNavigate,
  useOutletContext,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from "react-router";

import { Collapsible, Progress } from "@base-ui/react";

import { backofficeOrganizationContextScope } from "@/backoffice-runtime/resolved-scope";
import { isUploadDirectoryMarker } from "@/file-collection/create-upload-file-tree";
import { LofiReplicaGate, useLofiReplicaStatus } from "@/fragno/lofi/replica-gate";
import { createUploadClient } from "@/fragno/upload-client";
import type { UploadFileRecord } from "@/fragno/upload/file-record";
import {
  describeUploadReplicaSource,
  getUploadReplica,
  useReadyUploadFiles,
  type UploadReplicaSource,
} from "@/fragno/upload/lofi/replica";

import { uploadConnection } from "./connection.server";
import { deleteUploadFile } from "./data";
import { formatUploadTimestamp } from "./formatting";
import type { UploadLayoutContext } from "./layout-context";

type ExplorerSelectionKind = "root" | "folder" | "file";

type FilesLoaderData = {
  selectedFileKey: string | null;
  selectedNodeKind: ExplorerSelectionKind;
  selectedPrefix: string;
};

type FilesActionData = {
  ok: boolean;
  message: string;
  intent?: "delete-file";
  fileKey?: string;
};

type UploadQueueStatus = "queued" | "uploading" | "completed" | "failed";

type UploadQueueItem = {
  id: string;
  file: File;
  filename: string;
  sizeBytes: number;
  bytesUploaded: number;
  totalBytes: number;
  status: UploadQueueStatus;
  targetPrefix: string;
  errorMessage?: string;
};

type UploadTreeFolderNode = {
  name: string;
  prefix: string;
  folders: UploadTreeFolderNode[];
  files: UploadFileRecord[];
  fileCount: number;
  folderCount: number;
  totalSizeBytes: number;
};

type MutableUploadTreeFolderNode = {
  name: string;
  prefix: string;
  folders: MutableUploadTreeFolderNode[];
  folderMap: Map<string, MutableUploadTreeFolderNode>;
  files: UploadFileRecord[];
};

const SORT_COLLATOR = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const hasControlCharacters = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const createQueueItemId = () => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const toSafeFileSegment = (value: string) => {
  const sanitized = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  return sanitized || "file";
};

const splitFilename = (filename: string) => {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === filename.length - 1) {
    return {
      base: filename,
      extension: "",
    };
  }

  return {
    base: filename.slice(0, lastDot),
    extension: filename
      .slice(lastDot)
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, ""),
  };
};

const stripTrailingSlash = (value: string) => value.replace(/\/+$/, "");

const normalizeFolderPrefix = (value?: string | null) => {
  const trimmed = value?.trim().replace(/^\/+|\/+$/g, "") ?? "";
  return trimmed ? `${trimmed}/` : "";
};

const getPathSegments = (value: string) => value.split("/").filter((segment) => segment.length > 0);

const getParentPrefix = (fileKey: string) => {
  const parts = getPathSegments(fileKey);
  if (parts.length <= 1) {
    return "";
  }

  return `${parts.slice(0, -1).join("/")}/`;
};

const getAncestorPrefixes = (prefix: string) => {
  const segments = getPathSegments(stripTrailingSlash(prefix));
  const ancestors: string[] = [];

  for (let index = 0; index < segments.length; index += 1) {
    ancestors.push(`${segments.slice(0, index + 1).join("/")}/`);
  }

  return ancestors;
};

const getLeafLabel = (value: string) => {
  const parts = getPathSegments(value);
  return parts[parts.length - 1] ?? value;
};

const formatPrefixLabel = (prefix: string) => {
  if (!prefix) {
    return "/";
  }

  return `/${stripTrailingSlash(prefix)}`;
};

const createReadableUploadKey = (targetPrefix: string, filename: string) => {
  const { base, extension } = splitFilename(filename);
  const suffix = createQueueItemId().replace(/-/g, "").slice(0, 8);
  const safeBase = toSafeFileSegment(base || filename);
  return `${targetPrefix}${safeBase}-${suffix}${extension}`;
};

const toFolderErrorMessage = (reason: string) => {
  if (reason === "EMPTY") {
    return "Folder name is required.";
  }

  if (reason === "EMPTY_SEGMENT") {
    return "Folder paths cannot contain empty segments.";
  }

  if (reason === "DOT_SEGMENT") {
    return "Folder paths cannot use '.' or '..' segments.";
  }

  if (reason === "CONTROL_CHARACTERS") {
    return "Folder paths cannot contain control characters.";
  }

  if (reason === "TOO_LONG") {
    return "Folder path is too long.";
  }

  return "Folder path is invalid.";
};

const validateFolderPath = (value: string) => {
  if (value.length === 0) {
    return { valid: false as const, reason: "EMPTY" };
  }

  if (hasControlCharacters(value)) {
    return { valid: false as const, reason: "CONTROL_CHARACTERS" };
  }

  for (const segment of value.split("/")) {
    if (segment.length === 0) {
      return { valid: false as const, reason: "EMPTY_SEGMENT" };
    }

    if (segment === "." || segment === "..") {
      return { valid: false as const, reason: "DOT_SEGMENT" };
    }
  }

  return { valid: true as const };
};

const resolveFolderPrefix = (parentPrefix: string, input: string) => {
  const relativePrefix = normalizeFolderPrefix(input);
  if (!relativePrefix) {
    return { prefix: null, error: "Folder name is required." };
  }

  const fullPrefix = `${parentPrefix}${relativePrefix}`;
  const validation = validateFolderPath(stripTrailingSlash(fullPrefix));
  if (!validation.valid) {
    return {
      prefix: null,
      error: toFolderErrorMessage(validation.reason),
    };
  }

  return {
    prefix: fullPrefix,
    error: null,
  };
};

const toStatusLabel = (status: UploadQueueStatus) => {
  if (status === "queued") {
    return "Queued";
  }

  if (status === "uploading") {
    return "Uploading";
  }

  if (status === "completed") {
    return "Uploaded";
  }

  return "Failed";
};

const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
  if (!event.dataTransfer.types.includes("Files")) {
    return;
  }

  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
};

const toProgressPercent = (item: UploadQueueItem) => {
  if (item.totalBytes <= 0) {
    return item.status === "completed" ? 100 : 0;
  }

  return Math.max(0, Math.min(100, Math.round((item.bytesUploaded / item.totalBytes) * 100)));
};

const downloadBlob = (blob: Blob, filename: string) => {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    throw new Error("Downloading is only supported in the browser.");
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename || "download";
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
};

const parseSelectedNodeKind = (value?: string | null): ExplorerSelectionKind => {
  if (value === "file" || value === "folder" || value === "root") {
    return value;
  }

  return "root";
};

const buildSelectionHref = (
  orgSlug: string,
  selection:
    | { kind: "root" }
    | { kind: "folder"; prefix: string }
    | { kind: "file"; fileKey: string },
) => {
  const searchParams = new URLSearchParams();

  if (selection.kind === "root") {
    searchParams.set("node", "root");
  } else if (selection.kind === "folder") {
    searchParams.set("node", "folder");
    if (selection.prefix) {
      searchParams.set("prefix", stripTrailingSlash(selection.prefix));
    }
  } else {
    searchParams.set("node", "file");
    searchParams.set("fileKey", selection.fileKey);
  }

  const query = searchParams.toString();
  return `/backoffice/connections/upload/${encodeURIComponent(orgSlug)}/files${query ? `?${query}` : ""}`;
};

const createMutableFolderNode = (name: string, prefix: string): MutableUploadTreeFolderNode => ({
  name,
  prefix,
  folders: [],
  folderMap: new Map<string, MutableUploadTreeFolderNode>(),
  files: [],
});

const ensureFolderPath = (root: MutableUploadTreeFolderNode, prefix: string) => {
  let current = root;
  const pathSegments = getPathSegments(stripTrailingSlash(prefix));

  for (const segment of pathSegments) {
    const nextPrefix = current.prefix ? `${current.prefix}${segment}/` : `${segment}/`;
    let next = current.folderMap.get(segment);

    if (!next) {
      next = createMutableFolderNode(segment, nextPrefix);
      current.folderMap.set(segment, next);
      current.folders.push(next);
    }

    current = next;
  }
};

const buildUploadFileTree = (files: UploadFileRecord[], extraPrefixes: string[] = []) => {
  const root = createMutableFolderNode("Root", "");
  const allFolderPrefixes: string[] = [];

  for (const file of files) {
    const fileSegments = getPathSegments(file.fileKey);
    let current = root;

    for (const folderSegment of fileSegments.slice(0, -1)) {
      const nextPrefix = current.prefix
        ? `${current.prefix}${folderSegment}/`
        : `${folderSegment}/`;
      let next = current.folderMap.get(folderSegment);

      if (!next) {
        next = createMutableFolderNode(folderSegment, nextPrefix);
        current.folderMap.set(folderSegment, next);
        current.folders.push(next);
      }

      current = next;
    }

    current.files.push(file);
  }

  for (const prefix of extraPrefixes) {
    if (prefix) {
      ensureFolderPath(root, prefix);
    }
  }

  const foldersByPrefix = new Map<string, UploadTreeFolderNode>();

  const finalizeNode = (node: MutableUploadTreeFolderNode): UploadTreeFolderNode => {
    const folders = [...node.folders]
      .sort((left, right) => SORT_COLLATOR.compare(left.name, right.name))
      .map(finalizeNode);
    const filesForNode = [...node.files].sort((left, right) =>
      SORT_COLLATOR.compare(left.fileKey, right.fileKey),
    );
    let fileCount = filesForNode.length;
    let folderCount = folders.length;
    let totalSizeBytes = filesForNode.reduce((sum, file) => sum + file.sizeBytes, 0);

    for (const folder of folders) {
      fileCount += folder.fileCount;
      folderCount += folder.folderCount;
      totalSizeBytes += folder.totalSizeBytes;
    }

    const finalizedNode: UploadTreeFolderNode = {
      name: node.name,
      prefix: node.prefix,
      folders,
      files: filesForNode,
      fileCount,
      folderCount,
      totalSizeBytes,
    };

    foldersByPrefix.set(finalizedNode.prefix, finalizedNode);
    if (finalizedNode.prefix) {
      allFolderPrefixes.push(finalizedNode.prefix);
    }
    return finalizedNode;
  };

  return {
    root: finalizeNode(root),
    foldersByPrefix,
    allFolderPrefixes,
  };
};

const createSyntheticFolderNode = (prefix: string): UploadTreeFolderNode => ({
  name: getLeafLabel(stripTrailingSlash(prefix)),
  prefix,
  folders: [],
  files: [],
  fileCount: 0,
  folderCount: 0,
  totalSizeBytes: 0,
});

export async function loader({ request, context, url }: LoaderFunctionArgs) {
  uploadConnection.require({ request, context });

  let selectedNodeKind = parseSelectedNodeKind(url.searchParams.get("node"));
  let selectedPrefix = normalizeFolderPrefix(url.searchParams.get("prefix"));
  const requestedFileKey = url.searchParams.get("fileKey")?.trim() || null;

  if (selectedNodeKind === "folder" && !selectedPrefix) {
    selectedNodeKind = "root";
    selectedPrefix = "";
  }

  if (selectedNodeKind === "file" && !requestedFileKey) {
    selectedNodeKind = selectedPrefix ? "folder" : "root";
  }

  return {
    selectedFileKey: selectedNodeKind === "file" ? requestedFileKey : null,
    selectedNodeKind,
    selectedPrefix:
      selectedNodeKind === "file" && requestedFileKey
        ? getParentPrefix(requestedFileKey)
        : selectedPrefix,
  } satisfies FilesLoaderData;
}

export async function action({ request, context }: ActionFunctionArgs) {
  const { organization } = uploadConnection.require({ request, context }).resolvedScope;
  const formData = await request.formData();
  const intent = formData.get("intent");
  const fileKeyValue = formData.get("fileKey");
  const fileKey = typeof fileKeyValue === "string" ? fileKeyValue.trim() : "";

  if (!fileKey) {
    return {
      ok: false,
      message: "File key is required.",
    } satisfies FilesActionData;
  }

  if (intent === "delete-file") {
    const deleted = await deleteUploadFile(
      request,
      context,
      backofficeOrganizationContextScope(organization),
      fileKey,
    );
    if (!deleted.ok) {
      return {
        ok: false,
        message: deleted.error ?? "Unable to delete file.",
      } satisfies FilesActionData;
    }

    return {
      ok: true,
      message: "File deleted.",
      intent: "delete-file",
      fileKey,
    } satisfies FilesActionData;
  }

  return {
    ok: false,
    message: "Unknown file action.",
  } satisfies FilesActionData;
}

const UPLOAD_FILES_LOADING = <UploadFilesLoading />;

export default function BackofficeOrganizationUploadFiles() {
  const layoutContext = useOutletContext<UploadLayoutContext>();

  if (!layoutContext.persistenceSource) {
    const message =
      layoutContext.persistenceError ?? "Local Upload file persistence is unavailable.";

    return (
      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
        {message}
      </div>
    );
  }

  return (
    <ClientOnly fallback={UPLOAD_FILES_LOADING}>
      <Suspense fallback={UPLOAD_FILES_LOADING}>
        <SynchronizedUploadFiles
          key={describeUploadReplicaSource(layoutContext.persistenceSource).resourceKey}
          source={layoutContext.persistenceSource}
        />
      </Suspense>
    </ClientOnly>
  );
}

const UPLOAD_FILES_DOWNLOAD_TITLE = "Downloading Upload files…";

function UploadFilesLoading() {
  return (
    <>
      <BackofficeDownloadState title={UPLOAD_FILES_DOWNLOAD_TITLE} fraction={null} error={null} />
      <noscript>
        <span className="mt-space-100 block text-sm text-red-700 dark:text-red-200">
          JavaScript is required to open Upload files.
        </span>
      </noscript>
    </>
  );
}

function SynchronizedUploadFiles({ source }: { source: UploadReplicaSource }) {
  const replica = use(getUploadReplica(source));

  return (
    <LofiReplicaGate replica={replica} title={UPLOAD_FILES_DOWNLOAD_TITLE}>
      <UploadReplicaFiles replica={replica} />
    </LofiReplicaGate>
  );
}

function UploadReplicaFiles({ replica }: { replica: LofiSqliteClient }) {
  const status = useLofiReplicaStatus(replica);
  const reading = useReadyUploadFiles(replica);
  const files = useMemo<UploadFileRecord[]>(
    () =>
      reading.status === "ready"
        ? reading.data.filter((file) => !isUploadDirectoryMarker(file))
        : [],
    [reading],
  );
  // The replica has caught up, so the view's first result takes milliseconds.
  if (reading.status === "loading") {
    return null;
  }
  const filesError =
    reading.status === "error"
      ? "Upload file metadata could not be read. Reload to try again."
      : status.error !== null
        ? `Upload file synchronization failed and is retrying: ${status.error}`
        : null;

  return <UploadFilesView files={files} filesError={filesError} />;
}

function CreateFolderForm({
  parentPrefix,
  enabled,
  onCreate,
}: {
  parentPrefix: string;
  enabled: boolean;
  onCreate: (folderName: string) => string | null;
}) {
  const [folderName, setFolderName] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const createError = onCreate(folderName);
        setError(createError);
        if (!createError) {
          setFolderName("");
        }
      }}
      className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150"
    >
      <div className="flex flex-wrap items-start justify-between gap-space-100">
        <div>
          <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
            Create folder
          </p>
          <p className="mt-space-100 text-sm text-[var(--bo-muted)]">
            Add a child folder under{" "}
            <span className="font-semibold text-[var(--bo-fg)]">
              {formatPrefixLabel(parentPrefix)}
            </span>
            . It stays local until a file is uploaded into it.
          </p>
        </div>
      </div>

      <div className="mt-space-150 flex flex-col gap-space-100 sm:flex-row">
        <Input
          type="text"
          value={folderName}
          onChange={(event) => {
            setFolderName(event.target.value);
            setError(null);
          }}
          placeholder={parentPrefix ? "nested/reports" : "assets/images"}
          className="min-w-0 flex-1"
        />
        <Button variant="secondary" type="submit" disabled={!enabled || !folderName.trim()}>
          <Icon name="folder" className="h-3.5 w-3.5" />
          Create folder
        </Button>
      </div>

      {error ? (
        <p className="mt-space-100 text-xs text-red-500">{error}</p>
      ) : (
        <p className="mt-space-100 text-xs text-[var(--bo-muted-2)]">
          Use slash-delimited names like `reports/2026/march`.
        </p>
      )}
    </form>
  );
}

function useUploadFilesViewState({
  files,
  filesError,
}: {
  files: UploadFileRecord[];
  filesError: string | null;
}) {
  const { selectedFileKey, selectedNodeKind, selectedPrefix } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const navigate = useNavigate();
  const { organization } = useOutletContext<UploadLayoutContext>();
  const orgSlug = organization.slug;
  const uploadClient = useMemo(() => createUploadClient(orgSlug), [orgSlug]);
  const uploadHelpers = uploadClient.useUploadHelpers();
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [activeUploadPrefix, setActiveUploadPrefix] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadingFile, setDownloadingFile] = useState(false);
  const [dragDepth, setDragDepth] = useState(0);
  const [virtualFolders, setVirtualFolders] = useState<Set<string>>(() => new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileInputId = useId();

  const actionError = actionData && !actionData.ok ? actionData.message : null;
  const actionSuccess = actionData?.ok ? actionData.message : null;
  const deletedByAction =
    actionData?.ok === true &&
    actionData.intent === "delete-file" &&
    actionData.fileKey === selectedFileKey;
  const selectedFile = deletedByAction
    ? null
    : (files.find((file) => file.fileKey === selectedFileKey) ?? null);
  const actionBusy = navigation.state === "submitting";
  const selectedExplorerPrefix =
    selectedNodeKind === "file"
      ? getParentPrefix(selectedFile?.fileKey ?? selectedFileKey ?? "")
      : selectedPrefix;
  const extraFolderPrefixes = useMemo(() => {
    const prefixes = new Set(virtualFolders);
    if (selectedExplorerPrefix) {
      prefixes.add(selectedExplorerPrefix);
    }

    return [...prefixes].sort((left, right) => SORT_COLLATOR.compare(left, right));
  }, [selectedExplorerPrefix, virtualFolders]);
  const tree = useMemo(
    () => buildUploadFileTree(files, extraFolderPrefixes),
    [extraFolderPrefixes, files],
  );
  const [closedFolders, setClosedFolders] = useState<Set<string>>(() => new Set());
  const openFolders = useMemo(() => {
    const openPrefixes = new Set(
      tree.allFolderPrefixes.filter((prefix) => !closedFolders.has(prefix)),
    );
    for (const prefix of getAncestorPrefixes(selectedPrefix)) {
      openPrefixes.add(prefix);
    }

    return openPrefixes;
  }, [tree, closedFolders, selectedPrefix]);
  const selectedNodeKey =
    selectedNodeKind === "file" && selectedFileKey
      ? `file:${selectedFileKey}`
      : selectedNodeKind === "folder"
        ? `folder:${selectedPrefix}`
        : "root";
  const selectedFolderNode =
    selectedNodeKind === "root"
      ? tree.root
      : selectedNodeKind === "folder"
        ? (tree.foldersByPrefix.get(selectedPrefix) ?? createSyntheticFolderNode(selectedPrefix))
        : null;
  const uploadTargetPrefix =
    selectedNodeKind === "root" ? "" : selectedNodeKind === "folder" ? selectedPrefix : null;
  const folderQueue =
    uploadTargetPrefix === null
      ? []
      : uploadQueue.filter((item) => item.targetPrefix === uploadTargetPrefix);
  const hasFailedUploads = folderQueue.some((item) => item.status === "failed");
  const hasFinishedUploads = folderQueue.some(
    (item) => item.status === "completed" || item.status === "failed",
  );
  const nextQueuedUpload = uploadQueue.find((item) => item.status === "queued") ?? null;
  const pendingUploadsElsewhere =
    uploadTargetPrefix === null
      ? 0
      : uploadQueue.filter(
          (item) =>
            item.targetPrefix !== uploadTargetPrefix &&
            (item.status === "queued" || item.status === "uploading" || item.status === "failed"),
        ).length;
  const missingFileParentHref = buildSelectionHref(
    orgSlug,
    selectedPrefix ? { kind: "folder", prefix: selectedPrefix } : { kind: "root" },
  );
  const isDragActive = dragDepth > 0;

  const startUploads = useCallback(
    async (targetPrefix: string, options: { includeFailed?: boolean } = {}) => {
      if (uploadingFiles) {
        return;
      }

      const includeFailed = options.includeFailed ?? true;
      const candidates = uploadQueue.filter(
        (item) =>
          item.targetPrefix === targetPrefix &&
          (item.status === "queued" || (includeFailed && item.status === "failed")),
      );
      if (candidates.length === 0) {
        return;
      }

      setUploadError(null);
      setUploadingFiles(true);
      setActiveUploadPrefix(targetPrefix);

      try {
        for (const item of candidates) {
          setUploadQueue((previous) =>
            previous.map((entry) =>
              entry.id === item.id
                ? {
                    ...entry,
                    status: "uploading",
                    bytesUploaded: 0,
                    totalBytes: entry.sizeBytes,
                    errorMessage: undefined,
                  }
                : entry,
            ),
          );

          try {
            await uploadHelpers.createUploadAndTransfer(item.file, {
              fileKey: createReadableUploadKey(item.targetPrefix, item.filename),
              filename: item.filename,
              contentType: item.file.type || "application/octet-stream",
              onProgress: (progress) => {
                setUploadQueue((previous) =>
                  previous.map((entry) =>
                    entry.id === item.id
                      ? {
                          ...entry,
                          status: "uploading",
                          bytesUploaded: progress.bytesUploaded,
                          totalBytes:
                            progress.totalBytes > 0 ? progress.totalBytes : entry.totalBytes,
                        }
                      : entry,
                  ),
                );
              },
            });

            setUploadQueue((previous) =>
              previous.map((entry) =>
                entry.id === item.id
                  ? {
                      ...entry,
                      status: "completed",
                      bytesUploaded: entry.totalBytes,
                      errorMessage: undefined,
                    }
                  : entry,
              ),
            );
          } catch (error) {
            setUploadQueue((previous) =>
              previous.map((entry) =>
                entry.id === item.id
                  ? {
                      ...entry,
                      status: "failed",
                      errorMessage:
                        error instanceof Error ? error.message : "Upload failed for this file.",
                    }
                  : entry,
              ),
            );
          }
        }
      } catch (error) {
        setUploadError(error instanceof Error ? error.message : "Unable to run uploads.");
      } finally {
        setUploadingFiles(false);
        setActiveUploadPrefix(null);
      }
    },
    [uploadHelpers, uploadingFiles, uploadQueue],
  );

  useEffect(() => {
    setDragDepth(0);
  }, [selectedNodeKind, selectedPrefix, selectedFileKey]);

  useEffect(() => {
    if (uploadingFiles || !nextQueuedUpload) {
      return;
    }

    void startUploads(nextQueuedUpload.targetPrefix, { includeFailed: false });
  }, [nextQueuedUpload, startUploads, uploadingFiles]);

  const queueFilesForPrefix = (incomingFiles: File[], targetPrefix: string) => {
    if (incomingFiles.length === 0) {
      return;
    }

    setUploadError(null);
    setUploadQueue((previous) => [
      ...previous,
      ...incomingFiles.map((file) => ({
        id: createQueueItemId(),
        file,
        filename: file.name || "upload",
        sizeBytes: file.size,
        bytesUploaded: 0,
        totalBytes: file.size,
        status: "queued" as const,
        targetPrefix,
      })),
    ]);
  };

  const handleBrowseSelection = (event: ChangeEvent<HTMLInputElement>) => {
    if (uploadTargetPrefix === null) {
      return;
    }

    queueFilesForPrefix(Array.from(event.target.files ?? []), uploadTargetPrefix);
    event.target.value = "";
  };

  const handleDropFiles = (event: DragEvent<HTMLDivElement>) => {
    if (uploadTargetPrefix === null) {
      return;
    }

    event.preventDefault();
    setDragDepth(0);
    queueFilesForPrefix(Array.from(event.dataTransfer.files ?? []), uploadTargetPrefix);
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) {
      return;
    }

    event.preventDefault();
    setDragDepth((current) => current + 1);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) {
      return;
    }

    event.preventDefault();
    setDragDepth((current) => Math.max(0, current - 1));
  };

  const clearFinishedUploads = (targetPrefix: string) => {
    setUploadQueue((previous) =>
      previous.filter(
        (item) =>
          item.targetPrefix !== targetPrefix ||
          (item.status !== "completed" && item.status !== "failed"),
      ),
    );
  };

  const createFolder = (folderName: string): string | null => {
    if (uploadTargetPrefix === null) {
      return "Select a writable folder before creating a child folder.";
    }

    const result = resolveFolderPrefix(uploadTargetPrefix, folderName);
    if (!result.prefix) {
      return result.error;
    }
    const nextPrefix = result.prefix;

    if (!tree.foldersByPrefix.has(nextPrefix)) {
      setVirtualFolders((previous) => {
        if (previous.has(nextPrefix)) {
          return previous;
        }

        const next = new Set(previous);
        next.add(nextPrefix);
        return next;
      });
    }

    void navigate(buildSelectionHref(orgSlug, { kind: "folder", prefix: nextPrefix }));
    return null;
  };

  const setFolderOpen = (prefix: string, open: boolean) => {
    setClosedFolders((previous) => {
      const next = new Set(previous);

      if (open) {
        next.delete(prefix);
      } else {
        next.add(prefix);
      }

      return next;
    });
  };

  const handleDownloadFile = async () => {
    if (!selectedFile || downloadingFile) {
      return;
    }

    setDownloadError(null);
    setDownloadingFile(true);

    try {
      const response = await uploadHelpers.downloadFile(selectedFile.fileKey);
      const blob = await response.blob();
      downloadBlob(blob, selectedFile.filename || "download");
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : "Unable to download file.");
    } finally {
      setDownloadingFile(false);
    }
  };

  return {
    files,
    filesError,
    actionError,
    actionSuccess,
    uploadError,
    downloadError,
    orgSlug,
    selectedNodeKey,
    tree,
    openFolders,
    setFolderOpen,
    selectedNodeKind,
    selectedFile,
    missingFileParentHref,
    actionBusy,
    downloadingFile,
    handleDownloadFile,
    selectedFolderNode,
    selectedPrefix,
    uploadTargetPrefix,
    createFolder,
    isDragActive,
    handleDropFiles,
    handleDragEnter,
    handleDragLeave,
    fileInputId,
    fileInputRef,
    handleBrowseSelection,
    hasFailedUploads,
    startUploads,
    uploadingFiles,
    activeUploadPrefix,
    hasFinishedUploads,
    clearFinishedUploads,
    pendingUploadsElsewhere,
    folderQueue,
  } as const;
}

type UploadFilesViewState = ReturnType<typeof useUploadFilesViewState>;

function UploadFilesView({
  files,
  filesError,
}: {
  files: UploadFileRecord[];
  filesError: string | null;
}) {
  const state = useUploadFilesViewState({ files, filesError });

  const { actionError, actionSuccess, uploadError, downloadError } = state;

  return (
    <div className="space-y-space-150">
      {filesError ? <p className="text-xs text-red-500">{filesError}</p> : null}
      {actionError ? <p className="text-xs text-red-500">{actionError}</p> : null}
      {actionSuccess ? <p className="text-xs text-green-500">{actionSuccess}</p> : null}
      {uploadError ? <p className="text-xs text-red-500">{uploadError}</p> : null}
      {downloadError ? <p className="text-xs text-red-500">{downloadError}</p> : null}

      <section className="grid gap-space-150 lg:grid-cols-[minmax(18rem,0.92fr)_minmax(24rem,1.08fr)]">
        <UploadExplorerPanel state={state} />
        <UploadSelectionPanel state={state} />
      </section>
    </div>
  );
}

function UploadExplorerPanel({ state }: { state: UploadFilesViewState }) {
  const { files, orgSlug, selectedNodeKey, tree, openFolders, setFolderOpen } = state;

  return (
    <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150">
      <div className="flex flex-wrap items-start justify-between gap-space-100">
        <div>
          <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
            Explorer
          </p>
          <p className="mt-space-100 text-sm text-[var(--bo-muted)]">
            Browse the stored key hierarchy. Select a folder to upload into it or a file to inspect
            it.
          </p>
        </div>

        <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[10px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
          {files.length} loaded
        </span>
      </div>

      <nav
        aria-label="Upload file explorer"
        className="mt-space-150 rounded-sm border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-100"
      >
        <UploadRootTree
          tree={tree}
          orgSlug={orgSlug}
          selectedNodeKey={selectedNodeKey}
          openPrefixes={openFolders}
          onOpenChange={setFolderOpen}
        />
      </nav>
    </div>
  );
}

function UploadSelectionPanel({ state }: { state: UploadFilesViewState }) {
  return (
    <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150">
      {state.selectedNodeKind === "file" ? (
        <UploadFileSelectionPanel state={state} />
      ) : (
        <UploadFolderSelectionPanel state={state} />
      )}
    </div>
  );
}

function UploadFileSelectionPanel({ state }: { state: UploadFilesViewState }) {
  const { selectedFile, missingFileParentHref, actionBusy, downloadingFile, handleDownloadFile } =
    state;

  if (!selectedFile) {
    return (
      <div className="space-y-space-150">
        <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150">
          <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
            File detail
          </p>
          <p className="mt-space-100 text-sm text-[var(--bo-muted)]">
            The selected file is no longer available. Open its containing folder to upload a
            replacement or inspect nearby files.
          </p>
          <div className="mt-space-150">
            <ButtonLink variant="secondary" to={missingFileParentHref}>
              <Icon name="folder" className="h-3.5 w-3.5" />
              Open containing folder
            </ButtonLink>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-space-150">
      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150">
        <div className="flex flex-wrap items-start justify-between gap-space-100">
          <div>
            <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
              File detail
            </p>
            <p className="mt-space-100 text-lg font-semibold text-[var(--bo-fg)]">
              {selectedFile.filename}
            </p>
            <p className="mt-space-050 text-xs break-all text-[var(--bo-muted)]">
              {selectedFile.fileKey}
            </p>
          </div>

          <ButtonLink variant="secondary" to={missingFileParentHref}>
            Open folder
          </ButtonLink>
        </div>

        <div className="mt-space-150 grid gap-space-100 sm:grid-cols-2">
          <DetailStat label="Status" value={selectedFile.status} />
          <DetailStat label="Size" value={formatBytes(selectedFile.sizeBytes)} />
          <DetailStat label="Content type" value={selectedFile.contentType} />
          <DetailStat
            label="Created"
            value={formatUploadTimestamp(selectedFile.createdAt) || "Unknown"}
          />
          <DetailStat
            label="Updated"
            value={formatUploadTimestamp(selectedFile.updatedAt) || "Unknown"}
          />
        </div>
      </div>

      <div className="grid gap-space-100">
        <Button
          variant="secondary"
          onClick={() => void handleDownloadFile()}
          disabled={actionBusy || downloadingFile}
          className="w-full"
        >
          <Icon name="download" className="h-3.5 w-3.5" />
          {downloadingFile ? "Downloading…" : "Download file"}
        </Button>

        <Form method="post">
          <input type="hidden" name="intent" value="delete-file" />
          <input type="hidden" name="fileKey" value={selectedFile.fileKey} />
          <button
            type="submit"
            disabled={actionBusy}
            className="inline-flex w-full items-center justify-center gap-space-100 border border-red-300 bg-red-50 px-space-100 py-space-100 text-[11px] font-semibold tracking-[0.22em] text-red-600 uppercase transition-colors hover:border-red-400 disabled:opacity-60"
          >
            <Icon name="trash-2" className="h-3.5 w-3.5" />
            Delete file
          </button>
        </Form>
      </div>
    </div>
  );
}

function UploadFolderSelectionPanel({ state }: { state: UploadFilesViewState }) {
  const {
    selectedNodeKind,
    selectedFolderNode,
    selectedPrefix,
    uploadTargetPrefix,
    createFolder,
    isDragActive,
    handleDropFiles,
    handleDragEnter,
    handleDragLeave,
    fileInputId,
    fileInputRef,
    handleBrowseSelection,
    hasFailedUploads,
    startUploads,
    uploadingFiles,
    activeUploadPrefix,
    hasFinishedUploads,
    clearFinishedUploads,
    pendingUploadsElsewhere,
    folderQueue,
  } = state;

  return (
    <div className="space-y-space-150">
      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150">
        <div className="flex flex-wrap items-start justify-between gap-space-100">
          <div>
            <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
              Upload target
            </p>
            <p className="mt-space-100 text-lg font-semibold text-[var(--bo-fg)]">
              {selectedNodeKind === "root"
                ? "Root"
                : (selectedFolderNode?.name ?? getLeafLabel(stripTrailingSlash(selectedPrefix)))}
            </p>
            <p className="mt-space-050 text-xs text-[var(--bo-muted)]">
              Uploads land under{" "}
              <span className="font-semibold text-[var(--bo-fg)]">
                {formatPrefixLabel(uploadTargetPrefix ?? "")}
              </span>{" "}
              using readable collision-safe keys.
            </p>
          </div>
        </div>

        <div className="mt-space-150 grid gap-space-100 sm:grid-cols-3">
          <DetailStat label="Files" value={String(selectedFolderNode?.fileCount ?? 0)} />
          <DetailStat label="Nested folders" value={String(selectedFolderNode?.folderCount ?? 0)} />
          <DetailStat
            label="Stored size"
            value={formatBytes(selectedFolderNode?.totalSizeBytes ?? 0)}
          />
        </div>
      </div>

      <CreateFolderForm
        key={uploadTargetPrefix ?? "none"}
        parentPrefix={uploadTargetPrefix ?? ""}
        enabled={uploadTargetPrefix !== null}
        onCreate={createFolder}
      />

      <div
        className={
          isDragActive
            ? "border border-[color:var(--bo-accent)] bg-[var(--bo-accent-bg)] p-space-150"
            : "border border-dashed border-[color:var(--bo-border-strong)] bg-[var(--bo-panel-2)] p-space-150"
        }
        onDrop={handleDropFiles}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
      >
        <input
          id={fileInputId}
          ref={fileInputRef}
          type="file"
          multiple
          onChange={handleBrowseSelection}
          className="sr-only"
        />

        <div className="flex flex-col gap-space-150 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
              Drop zone
            </p>
            <p className="mt-space-100 text-sm text-[var(--bo-muted)]">
              Drag files here or choose them manually. New files upload straight into{" "}
              <span className="font-semibold text-[var(--bo-fg)]">
                {formatPrefixLabel(uploadTargetPrefix ?? "")}
              </span>
              .
            </p>
          </div>

          <div className="flex flex-wrap gap-space-100">
            <Button
              variant="secondary"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadTargetPrefix === null}
            >
              <Icon name="upload" className="h-3.5 w-3.5" />
              Choose files
            </Button>
            {hasFailedUploads ? (
              <Button
                variant="accent"
                onClick={() => {
                  if (uploadTargetPrefix !== null) {
                    void startUploads(uploadTargetPrefix);
                  }
                }}
                disabled={uploadingFiles || uploadTargetPrefix === null}
              >
                <Icon name="refresh-ccw" className="h-3.5 w-3.5" />
                {uploadingFiles && activeUploadPrefix === uploadTargetPrefix
                  ? "Uploading…"
                  : "Retry failed"}
              </Button>
            ) : null}
            <Button
              variant="secondary"
              onClick={() => {
                if (uploadTargetPrefix !== null) {
                  clearFinishedUploads(uploadTargetPrefix);
                }
              }}
              disabled={!hasFinishedUploads || uploadingFiles || uploadTargetPrefix === null}
            >
              <Icon name="trash-2" className="h-3.5 w-3.5" />
              Clear finished
            </Button>
          </div>
        </div>

        {pendingUploadsElsewhere > 0 ? (
          <p className="mt-space-100 text-xs text-[var(--bo-muted-2)]">
            {pendingUploadsElsewhere} queued, active, or failed upload
            {pendingUploadsElsewhere === 1 ? "" : "s"} in another folder.
          </p>
        ) : null}
      </div>

      {folderQueue.length > 0 ? (
        <div className="space-y-space-100">
          {folderQueue.map((item) => (
            <UploadQueueCard key={item.id} item={item} />
          ))}
        </div>
      ) : (
        <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] p-space-150 text-sm text-[var(--bo-muted)]">
          No files queued for {formatPrefixLabel(uploadTargetPrefix ?? "")} yet.
        </div>
      )}
    </div>
  );
}

function DetailStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-100">
      <p className="text-[10px] tracking-[0.22em] text-[var(--bo-muted-2)] uppercase">{label}</p>
      <p className="mt-space-100 text-sm font-semibold text-[var(--bo-fg)]">{value}</p>
    </div>
  );
}

function UploadQueueCard({ item }: { item: UploadQueueItem }) {
  const progressPercent = toProgressPercent(item);
  const statusTone =
    item.status === "failed"
      ? "text-red-500"
      : item.status === "completed"
        ? "text-green-500"
        : "text-[var(--bo-muted)]";

  return (
    <Progress.Root
      value={progressPercent}
      className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100"
      aria-valuetext={`${progressPercent}% uploaded`}
    >
      <div className="flex flex-wrap items-start justify-between gap-space-100">
        <div className="min-w-0">
          <Progress.Label className="block truncate text-sm font-semibold text-[var(--bo-fg)]">
            {item.filename}
          </Progress.Label>
          <p className="mt-space-050 text-[11px] text-[var(--bo-muted-2)]">
            Target {formatPrefixLabel(item.targetPrefix)}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <span className={`text-xs ${statusTone}`}>{toStatusLabel(item.status)}</span>
          <p className="mt-space-050 text-[11px] text-[var(--bo-muted-2)]">
            {formatBytes(item.bytesUploaded)} / {formatBytes(item.totalBytes)}
          </p>
        </div>
      </div>

      <Progress.Track className="mt-space-100 h-1.5 w-full overflow-hidden border border-[color:var(--bo-border)] bg-[var(--bo-panel)]">
        <Progress.Indicator
          className="h-full bg-[var(--bo-accent)] transition-[width]"
          style={{ width: `${progressPercent}%` }}
        />
      </Progress.Track>

      {item.errorMessage ? (
        <p className="mt-space-100 text-xs text-red-500">{item.errorMessage}</p>
      ) : null}
    </Progress.Root>
  );
}

function UploadRootTree({
  tree,
  orgSlug,
  selectedNodeKey,
  openPrefixes,
  onOpenChange,
}: {
  tree: ReturnType<typeof buildUploadFileTree>;
  orgSlug: string;
  selectedNodeKey: string;
  openPrefixes: ReadonlySet<string>;
  onOpenChange: (prefix: string, open: boolean) => void;
}) {
  const root = tree.root;
  const isSelected = selectedNodeKey === "root";

  return (
    <div className="space-y-space-050">
      <Link
        to={buildSelectionHref(orgSlug, { kind: "root" })}
        aria-current={isSelected ? "page" : undefined}
        className={
          isSelected
            ? "flex min-w-0 items-center justify-between gap-space-100 rounded-sm border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
            : "flex min-w-0 items-center justify-between gap-space-100 rounded-sm border border-transparent bg-transparent px-space-100 py-space-100 text-[var(--bo-muted)] transition-colors hover:border-[color:var(--bo-border)] hover:bg-[var(--bo-panel)] hover:text-[var(--bo-fg)]"
        }
      >
        <span className="flex min-w-0 items-center gap-space-100">
          <Icon name="folder" className="h-4 w-4 shrink-0" />
          <span className="truncate text-sm font-semibold">Workspace</span>
        </span>
        <span className="shrink-0 text-[11px] tracking-[0.22em] text-current/70 uppercase">
          {root.fileCount} files
        </span>
      </Link>

      {root.folders.length === 0 && root.files.length === 0 ? (
        <p className="px-space-100 py-space-100 text-xs text-[var(--bo-muted-2)]">
          No files in this workspace yet.
        </p>
      ) : (
        <div className="space-y-space-050 border-l border-[color:var(--bo-border)] pl-space-150">
          {root.folders.map((folder) => (
            <UploadFolderTreeNode
              key={folder.prefix}
              folder={folder}
              orgSlug={orgSlug}
              selectedNodeKey={selectedNodeKey}
              openPrefixes={openPrefixes}
              onOpenChange={onOpenChange}
            />
          ))}
          {root.files.map((file) => (
            <UploadFileTreeLeaf
              key={file.fileKey}
              file={file}
              orgSlug={orgSlug}
              selectedNodeKey={selectedNodeKey}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function UploadFolderTreeNode({
  folder,
  orgSlug,
  selectedNodeKey,
  openPrefixes,
  onOpenChange,
}: {
  folder: UploadTreeFolderNode;
  orgSlug: string;
  selectedNodeKey: string;
  openPrefixes: ReadonlySet<string>;
  onOpenChange: (prefix: string, open: boolean) => void;
}) {
  const isOpen = openPrefixes.has(folder.prefix);
  const isSelected = selectedNodeKey === `folder:${folder.prefix}`;
  const hasChildren = folder.folders.length > 0 || folder.files.length > 0;

  return (
    <Collapsible.Root
      open={isOpen}
      onOpenChange={(open) => {
        onOpenChange(folder.prefix, open);
      }}
    >
      <div className="space-y-space-050">
        <div className="flex items-center gap-space-100">
          {hasChildren ? (
            <Collapsible.Trigger
              aria-label={`${isOpen ? "Collapse" : "Expand"} ${folder.name}`}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-transparent bg-transparent text-[var(--bo-muted-2)] transition-colors hover:border-[color:var(--bo-border)] hover:bg-[var(--bo-panel)] hover:text-[var(--bo-fg)]"
            >
              <Icon
                name="chevron-right"
                className={`h-3.5 w-3.5 transition-transform ${isOpen ? "rotate-90" : ""}`}
              />
            </Collapsible.Trigger>
          ) : (
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center border border-transparent" />
          )}

          <Link
            to={buildSelectionHref(orgSlug, { kind: "folder", prefix: folder.prefix })}
            aria-current={isSelected ? "page" : undefined}
            className={
              isSelected
                ? "flex min-w-0 flex-1 items-center justify-between gap-space-100 rounded-sm border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
                : "flex min-w-0 flex-1 items-center justify-between gap-space-100 rounded-sm border border-transparent bg-transparent px-space-100 py-space-100 text-[var(--bo-muted)] transition-colors hover:border-[color:var(--bo-border)] hover:bg-[var(--bo-panel)] hover:text-[var(--bo-fg)]"
            }
          >
            <span className="flex min-w-0 items-center gap-space-100">
              {isOpen ? (
                <Icon name="folder" className="h-4 w-4 shrink-0" />
              ) : (
                <Icon name="folder" className="h-4 w-4 shrink-0" />
              )}
              <span className="truncate text-sm font-medium">{folder.name}</span>
            </span>

            <span className="shrink-0 text-[11px] tracking-[0.22em] text-current/70 uppercase">
              {folder.fileCount} files
            </span>
          </Link>
        </div>

        {hasChildren ? (
          <Collapsible.Panel keepMounted className="pl-space-200">
            <div className="space-y-space-050 border-l border-[color:var(--bo-border)] pl-space-150">
              {folder.folders.map((childFolder) => (
                <UploadFolderTreeNode
                  key={childFolder.prefix}
                  folder={childFolder}
                  orgSlug={orgSlug}
                  selectedNodeKey={selectedNodeKey}
                  openPrefixes={openPrefixes}
                  onOpenChange={onOpenChange}
                />
              ))}
              {folder.files.map((file) => (
                <UploadFileTreeLeaf
                  key={file.fileKey}
                  file={file}
                  orgSlug={orgSlug}
                  selectedNodeKey={selectedNodeKey}
                />
              ))}
            </div>
          </Collapsible.Panel>
        ) : null}
      </div>
    </Collapsible.Root>
  );
}

function UploadFileTreeLeaf({
  file,
  orgSlug,
  selectedNodeKey,
}: {
  file: UploadFileRecord;
  orgSlug: string;
  selectedNodeKey: string;
}) {
  const isSelected = selectedNodeKey === `file:${file.fileKey}`;
  const keyLeaf = getLeafLabel(file.fileKey);
  const showOriginalName = file.filename !== keyLeaf;

  return (
    <Link
      to={buildSelectionHref(orgSlug, { kind: "file", fileKey: file.fileKey })}
      aria-current={isSelected ? "page" : undefined}
      className={
        isSelected
          ? "flex items-start justify-between gap-space-100 rounded-sm border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
          : "flex items-start justify-between gap-space-100 rounded-sm border border-transparent bg-transparent px-space-100 py-space-100 text-[var(--bo-muted)] transition-colors hover:border-[color:var(--bo-border)] hover:bg-[var(--bo-panel)] hover:text-[var(--bo-fg)]"
      }
    >
      <span className="min-w-0">
        <span className="flex items-center gap-space-100">
          <Icon name="file" className="h-4 w-4 shrink-0 text-current/70" />
          <span className="truncate text-sm font-medium">{keyLeaf}</span>
        </span>
        <span className="mt-space-050 flex flex-wrap gap-space-100 text-[11px] text-current/70">
          <span>{formatBytes(file.sizeBytes)}</span>
          {showOriginalName ? <span className="truncate">{file.filename}</span> : null}
        </span>
      </span>
    </Link>
  );
}
