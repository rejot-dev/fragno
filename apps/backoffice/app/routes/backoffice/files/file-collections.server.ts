import { FILE_ROOTS } from "@leyway/api/v0/shared/file-system";
import type { BackofficeContextScope } from "@leyway/api/v0/shared/scope";
import type { RouterContextProvider } from "react-router";

import type { BackofficeObjectHandle, UploadCommands } from "@/backoffice-runtime/object-registry";
import type { FilesExplorerSource } from "@/components/backoffice/files-explorer";
import { createUploadFileCollection } from "@/file-collection/create-upload-file-collection";
import type { FileCollection } from "@/file-collection/file-collection";
import { backofficeStaticFileCollection } from "@/files/content/static";
import { requireBackofficeContext } from "@/fragno/auth/backoffice-principal.server";
import { createUploadRouteCaller } from "@/fragno/upload-server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

export type FilesOverviewCollection = Omit<FilesExplorerSource, "listing"> & {
  collection: FileCollection;
  clientSynchronization?: {
    kind: "upload";
  };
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
  const uploadObject = kernel.scoped("UPLOAD", execution.scope, runtime.objects.upload);
  return [
    {
      rootPath: FILE_ROOTS.static,
      rootTitle: "Static",
      rootDescription:
        "Immutable product-owned guidance, skills, codemode declarations, and static automations.",
      rootKind: "static",
      readOnly: true,
      persistence: "persistent",
      collection: backofficeStaticFileCollection(),
    },
    {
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
    },
  ];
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
