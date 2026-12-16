import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import type { BackofficeKernel } from "@/backoffice-runtime/kernel";
import type { BackofficeObjectRegistry } from "@/backoffice-runtime/object-registry";
import type { BackofficeRuntimeConfig } from "@/backoffice-runtime/runtime-services";
import { backofficeStaticFileCollection } from "@/files/content/static";
import {
  createBackofficeStateBackend,
  createWorkspacelessStateBackend,
} from "@/fragno/codemode/state-backend";

export async function readBackofficeAutomationSource({
  objects,
  kernel,
  execution,
  config,
  path,
}: {
  objects: BackofficeObjectRegistry;
  kernel: BackofficeKernel;
  execution: BackofficeExecutionContext;
  config: BackofficeRuntimeConfig;
  path: string;
}): Promise<string> {
  const staticFileCollection = backofficeStaticFileCollection();
  if (!config.bindings.upload) {
    return await createWorkspacelessStateBackend({ staticFileCollection }).readFile(path);
  }
  return await createBackofficeStateBackend({
    uploadObject: kernel.scoped("UPLOAD", execution.scope, objects.upload).http,
    staticFileCollection,
    sharedFolders: null,
  }).readFile(path);
}
