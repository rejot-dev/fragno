import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";

import type { BackofficeExecutionContext } from "@/backoffice-runtime/context";
import { type BackofficeKernel, isBackofficeForbiddenError } from "@/backoffice-runtime/kernel";

/**
 * Why the execution may not read or modify its scope's files, or null when it may. Reaching a scope
 * is not enough: people read an app's workspace, but only the app changes it.
 */
export async function uploadRefusal(
  kernel: BackofficeKernel,
  execution: BackofficeExecutionContext,
  access: keyof typeof BACKOFFICE_PERMISSION.upload,
): Promise<Response | null> {
  try {
    await kernel.assertAuthorized({ execution, operation: BACKOFFICE_PERMISSION.upload[access] });
    return null;
  } catch (error) {
    if (isBackofficeForbiddenError(error)) {
      return new Response(error.message, { status: 403 });
    }
    throw error;
  }
}
