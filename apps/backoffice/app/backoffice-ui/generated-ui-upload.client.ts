import type { GeneratedUiUploadedFile } from "@fragno-private/backoffice-ui/generated-ui-upload";
import {
  runUploadsKeyPrefix,
  workspaceFileKey,
  workspacePath,
} from "@leyway/api/v0/shared/file-system";
import {
  backofficeContextScopesEqual,
  type BackofficeRoutableScope,
} from "@leyway/api/v0/shared/scope";

import type { UploadProgress } from "@fragno-dev/upload";

import { createScopedUploadHelpers } from "@/fragno/upload-client";
import { workspaceFileName } from "@/lib/workspace-file-name";

/**
 * Uploads a generated UI's file into the scope's workspace, keeping its name. The random folder
 * keeps each upload of a run apart, so two files with the same name do not replace each other.
 * The file it replaces is deleted once the new one is uploaded, unless this run's forms did not
 * upload it into the same workspace, such as a file the workflow put in the form.
 */
export async function uploadGeneratedUiFile({
  scope,
  file,
  replaces,
  instanceId,
  onProgress,
}: {
  scope: BackofficeRoutableScope;
  file: File;
  replaces: GeneratedUiUploadedFile | null;
  instanceId: string;
  onProgress: (progress: UploadProgress) => void;
}): Promise<GeneratedUiUploadedFile> {
  const fileKey = `${runUploadsKeyPrefix(instanceId)}${crypto.randomUUID()}/${workspaceFileName(file.name)}`;
  const result = await createScopedUploadHelpers(scope).createUploadAndTransfer(file, {
    fileKey,
    onProgress,
  });

  if (result.kind !== "published") {
    throw new Error("Generated UI uploads must publish their file to the workspace.");
  }

  // The replaced reference comes from the workflow, which may name any scope's file; only one this
  // run uploaded to the same workspace is deleted, so a form cannot spend the person's access on
  // another scope's files.
  const replacedFileKey = replaces ? workspaceFileKey(replaces.path) : null;
  if (
    replaces &&
    backofficeContextScopesEqual(replaces.scope, scope) &&
    replacedFileKey?.startsWith(runUploadsKeyPrefix(instanceId))
  ) {
    try {
      await createScopedUploadHelpers(scope).deleteFile(replacedFileKey);
    } catch (error) {
      // The new file is uploaded and the form holds it; a leftover file must not undo that.
      console.error("Could not delete the replaced generated UI upload.", error);
    }
  }

  return {
    scope,
    path: workspacePath(result.file.fileKey),
    filename: file.name,
    sizeBytes: result.file.sizeBytes,
    contentType: result.file.contentType,
  };
}
