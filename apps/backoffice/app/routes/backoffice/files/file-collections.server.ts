import { FILE_ROOTS } from "@leyway/api/v0/shared/file-system";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import type { BackofficeObjectHandle, UploadCommands } from "@/backoffice-runtime/object-registry";
import type { FilesExplorerSource } from "@/components/backoffice/files-explorer";
import { createUploadFileCollection } from "@/file-collection/create-upload-file-collection";
import type { FileCollection } from "@/file-collection/file-collection";
import { backofficeStaticFileCollection } from "@/files/content/static";
import { createBackofficeSystemFileCollection } from "@/files/content/system";
import { requireBackofficeContext } from "@/fragno/auth/backoffice-principal.server";
import { createUploadRouteCaller } from "@/fragno/upload-server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

export type FilesOverviewCollection = Omit<FilesExplorerSource, "listing"> & {
  collection: FileCollection;
  clientSynchronization?: {
    kind: "upload";
  };
};

export const filesOverviewRootPathsForScope = (
  scope: BackofficeContextScope,
): readonly string[] => {
  switch (scope.kind) {
    case "system":
      return [FILE_ROOTS.system];
    case "org":
    case "user":
    case "app":
    case "project":
      return [FILE_ROOTS.static, FILE_ROOTS.workspace];
    default:
      throw new Error("Unsupported Backoffice file scope kind.", { cause: scope satisfies never });
  }
};

export async function createFilesOverviewCollections({
  request,
  context,
  scope,
}: {
  request: Request;
  context: Readonly<RouterContextProvider>;
  scope: BackofficeContextScope;
}): Promise<FilesOverviewCollection[]> {
  const { runtime, kernel } = context.get(BackofficeWorkerContext);
  const execution = await requireBackofficeContext(request, context, scope);
  const rootPaths = filesOverviewRootPathsForScope(execution.scope);
  const collections: FilesOverviewCollection[] = [];

  if (rootPaths.includes(FILE_ROOTS.system)) {
    collections.push({
      rootPath: FILE_ROOTS.system,
      rootTitle: "System",
      rootDescription: "Admin-only system-scope automations and metadata.",
      rootKind: "static",
      readOnly: true,
      persistence: "persistent",
      collection: createBackofficeSystemFileCollection(),
    });
  }

  if (rootPaths.includes(FILE_ROOTS.static)) {
    collections.push({
      rootPath: FILE_ROOTS.static,
      rootTitle: "Static",
      rootDescription:
        "Immutable product-owned guidance, skills, codemode declarations, and static automations.",
      rootKind: "static",
      readOnly: true,
      persistence: "persistent",
      collection: backofficeStaticFileCollection(),
    });
  }

  if (rootPaths.includes(FILE_ROOTS.workspace)) {
    const uploadObject = kernel.scoped("UPLOAD", execution.scope, runtime.objects.upload);
    collections.push({
      rootPath: FILE_ROOTS.workspace,
      rootTitle: "Workspace",
      rootDescription: `Persistent ${execution.scope.kind}-scoped workspace files.`,
      rootKind: "upload",
      readOnly: false,
      persistence: "persistent",
      collection: createWorkspaceFileCollection(uploadObject, request),
      clientSynchronization: {
        kind: "upload",
      },
    });
  }

  return collections;
}

function createWorkspaceFileCollection(
  uploadObject: BackofficeObjectHandle<UploadCommands>,
  request: Request,
): FileCollection {
  return createUploadFileCollection({
    routes: createUploadRouteCaller(uploadObject.http, request),
    getFileResponse: ({ fileKey }) => fetchUploadFile(uploadObject, request, fileKey),
  });
}

function fetchUploadFile(
  uploadObject: BackofficeObjectHandle<UploadCommands>,
  request: Request,
  fileKey: string,
): Promise<Response> {
  const url = new URL("/api/upload/files/by-key/content", request.url);
  url.searchParams.set("key", fileKey);
  return uploadObject.http.fetch(new Request(url, { headers: request.headers }));
}
