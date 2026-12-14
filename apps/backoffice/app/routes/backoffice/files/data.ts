import { FILE_ROOTS } from "@leyway/api/v0/shared/file-system";
import {
  type BackofficeContextScope,
  isBackofficeRoutableScope,
} from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import type {
  FilesExplorerListing,
  FilesExplorerSelectedContent,
  FilesExplorerSource,
} from "@/components/backoffice/files-explorer";
import type { FilesExplorerSearchGroup } from "@/components/backoffice/files-explorer/view";
import type { FileTreeEntry } from "@/file-collection/file-collection";
import { fetchUploadAdapterIdentity } from "@/fragno/upload/adapter-identity.server";
import type { UploadReplicaSource } from "@/fragno/upload/lofi/replica";

import {
  createFilesOverviewCollections,
  type FilesOverviewCollection,
} from "./file-collections.server";

const FILES_EXPLORER_ROOT_ORDER = [FILE_ROOTS.workspace, FILE_ROOTS.static, FILE_ROOTS.system];
const FILES_EXPLORER_DEFAULT_PATH = FILE_ROOTS.workspace;
const FILES_EXPLORER_MAX_TEXT_PREVIEW_BYTES = 1024 * 1024;

export type FilesExplorerSourceSnapshot = FilesExplorerSource & {
  synchronization?: {
    kind: "upload";
    source: UploadReplicaSource;
  };
};

type FilesExplorerLoaderData = {
  sources: FilesExplorerSourceSnapshot[];
  selectedPath: string | null;
  selectedContent: FilesExplorerSelectedContent | null;
  loadError: string | null;
  searchQuery: string;
  searchGroups: FilesExplorerSearchGroup[];
};

export async function loadFilesExplorerData({
  request,
  context,
  scope,
  requestedPath: routeRequestedPath,
}: {
  request: Request;
  context: Readonly<RouterContextProvider>;
  scope: BackofficeContextScope;
  requestedPath?: string | null;
}): Promise<FilesExplorerLoaderData> {
  const registrations = await createFilesOverviewCollections({ request, context, scope });
  const synchronization = await resolveUploadSynchronization({
    request,
    context,
    scope,
    registrations,
  });
  const loadedCollections = await loadCollectionSources(registrations, synchronization.source);
  const requestedPath = routeRequestedPath?.trim() || null;
  const searchQuery = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  const defaultPath =
    loadedCollections.collections.find(
      ({ source }) => source.rootPath === FILES_EXPLORER_DEFAULT_PATH,
    )?.source.rootPath ??
    loadedCollections.collections[0]?.source.rootPath ??
    null;
  let selectedPath = requestedPath ?? defaultPath;
  let loadError = loadedCollections.errors.length > 0 ? loadedCollections.errors.join(" ") : null;
  loadError = appendOptionalLoadError(loadError, synchronization.error);
  const sources = loadedCollections.collections.map(({ source }) => source);
  let selection = selectedPath
    ? findCollectionSelection(loadedCollections.collections, selectedPath)
    : null;
  if (selection) {
    selectedPath = canonicalSelectionPath(selection);
  }

  if (selectedPath && !selection && !findSynchronizedSourceForPath(sources, selectedPath)) {
    loadError = appendLoadError(loadError, `Path '${selectedPath}' could not be found.`);
    selectedPath = defaultPath;
    selection = selectedPath
      ? findCollectionSelection(loadedCollections.collections, selectedPath)
      : null;
  }

  const search = searchQuery
    ? await searchCollectionSources(loadedCollections.collections, searchQuery)
    : { groups: [], errors: [] };
  if (search.errors.length > 0) {
    loadError = appendLoadError(loadError, search.errors.join(" "));
  }

  return {
    sources: orderExplorerSources(sources),
    selectedPath,
    selectedContent: selection
      ? await readSelectedTextContent(selection)
      : selectedPath
        ? await readSynchronizedTextContent(loadedCollections.collections, selectedPath)
        : null,
    loadError,
    searchQuery,
    searchGroups: search.groups,
  };
}

async function searchCollectionSources(
  collections: readonly LoadedCollection[],
  query: string,
): Promise<{ groups: FilesExplorerSearchGroup[]; errors: string[] }> {
  const results = await Promise.allSettled(
    collections.map(
      async ({ registration, source }): Promise<FilesExplorerSearchGroup> => ({
        rootPath: source.rootPath,
        rootTitle: source.rootTitle,
        matches: (
          await registration.collection.searchFiles("**", [query], {
            contextBefore: 1,
            contextAfter: 1,
            maxMatches: 50,
          })
        ).matches.map((match) => ({
          ...match,
          path: `${source.rootPath}/${match.path}`,
        })),
      }),
    ),
  );
  const groups: FilesExplorerSearchGroup[] = [];
  const errors: string[] = [];

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      groups.push(result.value);
      return;
    }

    const title = collections[index]?.source.rootTitle ?? "File collection";
    const message = result.reason instanceof Error ? result.reason.message : "Unknown error.";
    errors.push(`${title} could not be searched: ${message}`);
  });

  return { groups, errors };
}

type LoadedCollection = {
  registration: FilesOverviewCollection;
  source: FilesExplorerSourceSnapshot;
};

/**
 * Each collection's source. Where this browser can synchronize a collection, its files load into
 * the browser's replica, which lists them; until then the tree shows them loading. Anywhere else
 * the server lists them.
 */
async function loadCollectionSources(
  registrations: readonly FilesOverviewCollection[],
  synchronization: UploadReplicaSource | null,
): Promise<{
  collections: LoadedCollection[];
  errors: string[];
}> {
  const results = await Promise.allSettled(
    registrations.map(async (registration): Promise<LoadedCollection> => {
      if (registration.clientSynchronization && synchronization) {
        return {
          registration,
          source: {
            ...createExplorerSource(registration, {
              status: "loading",
              fraction: null,
              error: null,
            }),
            synchronization: { kind: "upload", source: synchronization },
          },
        };
      }
      return {
        registration,
        source: createExplorerSource(registration, {
          status: "listed",
          tree: await registration.collection.getTree(),
        }),
      };
    }),
  );
  const collections: LoadedCollection[] = [];
  const errors: string[] = [];

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      collections.push(result.value);
      return;
    }

    const registration = registrations[index];
    const title = registration?.rootTitle ?? "File collection";
    const message = result.reason instanceof Error ? result.reason.message : "Unknown error.";
    errors.push(`${title} could not be loaded: ${message}`);
  });

  return { collections, errors };
}

function createExplorerSource(
  registration: FilesOverviewCollection,
  listing: FilesExplorerListing,
): FilesExplorerSource {
  return {
    listing,
    rootPath: registration.rootPath,
    rootTitle: registration.rootTitle,
    ...(registration.rootDescription ? { rootDescription: registration.rootDescription } : {}),
    ...(registration.rootKind ? { rootKind: registration.rootKind } : {}),
    ...(registration.readOnly !== undefined ? { readOnly: registration.readOnly } : {}),
    ...(registration.persistence ? { persistence: registration.persistence } : {}),
    ...(registration.detailFields ? { detailFields: registration.detailFields } : {}),
  };
}

/**
 * Where this browser synchronizes Upload collections from; null where it cannot, with why when
 * that is a failure.
 */
async function resolveUploadSynchronization({
  request,
  context,
  scope,
  registrations,
}: {
  request: Request;
  context: Readonly<RouterContextProvider>;
  scope: BackofficeContextScope;
  registrations: readonly FilesOverviewCollection[];
}): Promise<{ source: UploadReplicaSource | null; error: string | null }> {
  const hasUploadSynchronization = registrations.some(
    (registration) => registration.clientSynchronization?.kind === "upload",
  );
  if (!hasUploadSynchronization || !isBackofficeRoutableScope(scope)) {
    return { source: null, error: null };
  }

  try {
    return {
      source: {
        scope,
        adapterIdentity: await fetchUploadAdapterIdentity(request, context, scope),
      },
      error: null,
    };
  } catch (error) {
    return {
      source: null,
      error:
        error instanceof Error
          ? `Workspace local synchronization is unavailable: ${error.message}`
          : "Workspace local synchronization is unavailable.",
    };
  }
}

function findSynchronizedSourceForPath(
  sources: readonly FilesExplorerSourceSnapshot[],
  path: string,
): FilesExplorerSourceSnapshot | null {
  return (
    sources.find(
      (source) =>
        source.synchronization !== undefined &&
        (path === source.rootPath || path.startsWith(`${source.rootPath}/`)),
    ) ?? null
  );
}

type CollectionSelection = LoadedCollection & {
  relativePath: string;
  entry: FileTreeEntry | null;
};

function findCollectionSelection(
  collections: readonly LoadedCollection[],
  selectedPath: string,
): CollectionSelection | null {
  for (const collection of collections) {
    const rootPath = collection.source.rootPath;
    if (selectedPath === rootPath) {
      return { ...collection, relativePath: "", entry: null };
    }
    if (!selectedPath.startsWith(`${rootPath}/`)) {
      continue;
    }

    const relativePath = selectedPath.slice(rootPath.length + 1).replace(/\/$/u, "");
    const { listing } = collection.source;
    // A synchronized collection's files are listed in the browser, so its paths are not found here.
    const entry =
      listing.status === "listed"
        ? listing.tree.entries.find((candidate) => candidate.path === relativePath)
        : undefined;
    if (!entry) {
      return null;
    }
    return { ...collection, relativePath, entry };
  }

  return null;
}

function canonicalSelectionPath(selection: CollectionSelection): string {
  if (!selection.entry) {
    return selection.source.rootPath;
  }

  const path = `${selection.source.rootPath}/${selection.relativePath}`;
  return selection.entry.kind === "directory" ? `${path}/` : path;
}

async function readSelectedTextContent(
  selection: CollectionSelection,
): Promise<FilesExplorerSelectedContent | null> {
  if (
    selection.entry?.kind !== "file" ||
    !isTextFile(selection.entry.path, selection.entry.contentType) ||
    (selection.entry.sizeBytes ?? 0) > FILES_EXPLORER_MAX_TEXT_PREVIEW_BYTES
  ) {
    return null;
  }

  const content = await selection.registration.collection.getFile(selection.relativePath);
  if (!content) {
    return null;
  }

  return {
    path: `${selection.source.rootPath}/${selection.relativePath}`,
    text: await new Response(content.body).text(),
    contentType: content.contentType,
  };
}

/** Synchronized collections have no server tree, so the file's response decides its preview. */
async function readSynchronizedTextContent(
  collections: readonly LoadedCollection[],
  selectedPath: string,
): Promise<FilesExplorerSelectedContent | null> {
  const collection = collections.find(
    ({ source }) =>
      source.synchronization !== undefined && selectedPath.startsWith(`${source.rootPath}/`),
  );
  if (!collection || selectedPath.endsWith("/")) {
    return null;
  }

  const content = await collection.registration.collection.getFile(
    selectedPath.slice(collection.source.rootPath.length + 1),
  );
  if (!content) {
    return null;
  }
  if (
    !isTextFile(selectedPath, content.contentType) ||
    content.sizeBytes === null ||
    content.sizeBytes > FILES_EXPLORER_MAX_TEXT_PREVIEW_BYTES
  ) {
    await content.body.cancel();
    return null;
  }

  return {
    path: selectedPath,
    text: await new Response(content.body).text(),
    contentType: content.contentType,
  };
}

function isTextFile(path: string, contentType: string | null): boolean {
  if (contentType?.startsWith("text/")) {
    return true;
  }
  if (
    contentType &&
    /(?:json|javascript|typescript|xml|yaml|toml|shellscript)/iu.test(contentType)
  ) {
    return true;
  }
  return /\.(?:md|mdx|txt|log|json|js|jsx|ts|tsx|css|html|xml|yml|yaml|toml|ini|sh)$/iu.test(path);
}

function orderExplorerSources(
  sources: readonly FilesExplorerSourceSnapshot[],
): FilesExplorerSourceSnapshot[] {
  const rankByRootPath = new Map<string, number>(
    FILES_EXPLORER_ROOT_ORDER.map((rootPath, index) => [rootPath, index]),
  );
  return [...sources].sort(
    (left, right) =>
      (rankByRootPath.get(left.rootPath) ?? Number.MAX_SAFE_INTEGER) -
      (rankByRootPath.get(right.rootPath) ?? Number.MAX_SAFE_INTEGER),
  );
}

function appendLoadError(current: string | null, next: string): string {
  return current ? `${current} ${next}` : next;
}

function appendOptionalLoadError(current: string | null, next: string | null): string | null {
  return next ? appendLoadError(current, next) : current;
}
