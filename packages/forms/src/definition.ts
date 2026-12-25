import type { TypedUnitOfWork } from "@fragno-dev/db/unit-of-work";
import { z } from "zod";

import { defineFragment } from "@fragno-dev/core";
import { withDatabase, type Cursor, type HookFn } from "@fragno-dev/db";

import type { FormsConfig, StaticForm } from ".";
import type {
  Form,
  FormCreatedHookPayload,
  FormDeletedHookPayload,
  FormResponseSubmittedHookPayload,
  JSONSchema,
  StoredFormHookPayload,
  NewForm,
  UpdateForm,
  FormStatus,
  UIElementSchema,
} from "./models";
import { formsSchema, FORM_RESPONSE_PAGINATION_INDEX_NAME } from "./schema";

export type ValidatedData<T = Record<string, unknown>> = T;
export type ValidationResult =
  | { success: true; data: ValidatedData }
  | {
      success: false;
      error: { message: string; errors: Array<{ instancePath: string; message: string }> };
    };

// External to this fragment
const asExternalForm = <
  T extends { id: { externalId: string }; status: string; dataSchema: unknown; uiSchema: unknown },
>(
  form: T,
) => ({
  ...form,
  id: form.id.externalId,
  status: form.status as FormStatus,
  dataSchema: form.dataSchema as JSONSchema,
  uiSchema: form.uiSchema as UIElementSchema,
});

const asExternalResponse = <
  T extends {
    id: { externalId: string };
    formId: string | null;
    data: unknown;
    ip: string | null;
    userAgent: string | null;
  },
>(
  response: T,
) => ({
  ...response,
  id: response.id.externalId,
  data: response.data as Record<string, unknown>,
});

/** Cursor pagination options for reading submissions in stable submitted-at order. */
export interface SubmissionListOptions {
  sortOrder: "asc" | "desc";
  pageSize: number;
  cursor: Cursor | null;
}

type FormsHooksMap = {
  onFormCreated: HookFn<FormCreatedHookPayload>;
  onFormUpdated: HookFn<StoredFormHookPayload>;
  onFormDeleted: HookFn<FormDeletedHookPayload>;
  onResponseSubmitted: HookFn<FormResponseSubmittedHookPayload>;
};

type FormsUow = TypedUnitOfWork<typeof formsSchema, unknown[], unknown, FormsHooksMap>;

export interface ResponseMetadata {
  ip: string | null;
  userAgent: string | null;
}

function serializeStoredFormHookPayload(form: Form): StoredFormHookPayload {
  return {
    ...form,
    createdAt: form.createdAt.toISOString(),
    updatedAt: form.updatedAt.toISOString(),
  };
}

function validateData(schema: JSONSchema, data: Record<string, unknown>): ValidationResult {
  const zodSchema = z.fromJSONSchema(schema);
  const result = zodSchema.safeParse(data);

  if (result.success) {
    return { success: true, data: result.data as ValidatedData };
  }
  return {
    success: false,

    error: {
      message: "Validation failed",
      errors: result.error.issues.map((e) => ({
        instancePath: "/" + e.path.join("/"),
        message: e.message,
      })),
    },
  };
}

function recordResponse(
  uow: FormsUow,
  form: { id: string; version: number },
  data: ValidatedData,
  metadata: ResponseMetadata,
): string {
  const submittedAt = new Date();
  const response = {
    formId: form.id,
    formVersion: form.version,
    data,
    ip: metadata.ip,
    userAgent: metadata.userAgent,
  };
  const responseId = uow.create("response", { ...response, submittedAt });
  uow.triggerHook("onResponseSubmitted", {
    ...response,
    id: responseId.externalId,
    submittedAt: submittedAt.toISOString(),
  });
  return responseId.externalId;
}

export const formsFragmentDef = defineFragment<FormsConfig>("forms")
  .extend(withDatabase(formsSchema))
  .provideHooks<FormsHooksMap>(({ defineHook, config }) => ({
    onFormCreated: defineHook(async function (payload) {
      await config.onFormCreated?.(payload, this);
    }),
    onFormUpdated: defineHook(async function (payload) {
      await config.onFormUpdated?.(payload, this);
    }),
    onFormDeleted: defineHook(async function (payload) {
      await config.onFormDeleted?.(payload, this);
    }),
    onResponseSubmitted: defineHook(async function (payload) {
      await config.onResponseSubmitted?.(payload, this);
    }),
  }))
  .providesBaseService(({ defineService }) =>
    defineService({
      createForm: function (input: NewForm) {
        return this.serviceTx(formsSchema)
          .mutate(({ uow }) => {
            const createdAt = new Date();
            const formId = uow.create("form", {
              ...input,
              createdAt,
              updatedAt: createdAt,
            });
            uow.triggerHook("onFormCreated", {
              ...input,
              id: formId.externalId,
              createdAt: createdAt.toISOString(),
            });
            return formId;
          })
          .transform(({ mutateResult }) => mutateResult.externalId)
          .build();
      },

      getForm: function (id: string) {
        return this.serviceTx(formsSchema)
          .retrieve((uow) =>
            uow.findFirst("form", (b) => b.whereIndex("primary", (eb) => eb("id", "=", id))),
          )
          .transformRetrieve(([form]) => (form ? asExternalForm(form) : null))
          .build();
      },

      getFormBySlug: function (slug: string) {
        return this.serviceTx(formsSchema)
          .retrieve((uow) =>
            uow.findFirst("form", (b) =>
              b.whereIndex("idx_form_slug", (eb) => eb("slug", "=", slug)),
            ),
          )
          .transformRetrieve(([form]) => (form ? asExternalForm(form) : null))
          .build();
      },

      updateForm: function (id: string, input: UpdateForm) {
        return this.serviceTx(formsSchema)
          .retrieve((uow) =>
            uow.find("form", (b) => b.whereIndex("primary", (eb) => eb("id", "=", id))),
          )
          .mutate(({ uow, retrieveResult: [currentForms] }) => {
            if (currentForms.length === 0) {
              return { success: false };
            }
            // TODO: length > 1 ?

            const currentForm = currentForms[0];

            // Only increment version if changing data schema
            const newVersion = input.dataSchema ? currentForm.version + 1 : currentForm.version;
            const updatedAt = new Date();
            const updatedForm = asExternalForm({
              ...currentForm,
              ...input,
              version: newVersion,
              updatedAt,
            });

            uow.update("form", currentForm.id, (b) => {
              b.set({ ...input, version: newVersion, updatedAt }).check();
            });
            uow.triggerHook("onFormUpdated", serializeStoredFormHookPayload(updatedForm));

            return { success: true };
          })
          .build();
      },

      listForms: function () {
        return this.serviceTx(formsSchema)
          .retrieve((uow) => uow.find("form", (b) => b.whereIndex("primary")))
          .transformRetrieve(([forms]) => forms.map(asExternalForm))
          .build();
      },

      deleteForm: function (id: string) {
        return this.serviceTx(formsSchema)
          .retrieve((uow) =>
            // The form is read first, so a submission that commits between the two reads is either
            // seen by the second one or fails the version check on the delete.
            uow
              .findFirst("form", (b) => b.whereIndex("primary", (eb) => eb("id", "=", id)))
              .findFirst("response", (b) =>
                b.whereIndex(FORM_RESPONSE_PAGINATION_INDEX_NAME, (eb) => eb("formId", "=", id)),
              ),
          )
          .mutate(({ uow, retrieveResult: [currentForm, existingResponse] }) => {
            if (!currentForm) {
              return { success: false as const, reason: "NOT_FOUND" as const };
            }
            if (existingResponse) {
              return { success: false as const, reason: "FORM_HAS_RESPONSES" as const };
            }

            const deletedAt = new Date();
            uow.delete("form", currentForm.id, (b) => b.check());
            uow.triggerHook("onFormDeleted", {
              ...serializeStoredFormHookPayload(asExternalForm(currentForm)),
              deletedAt: deletedAt.toISOString(),
            });
            return { success: true as const };
          })
          .build();
      },

      validateData,

      submitForm: function (
        slug: string,
        data: Record<string, unknown>,
        metadata: ResponseMetadata,
      ) {
        return this.serviceTx(formsSchema)
          .retrieve((uow) =>
            uow.findFirst("form", (b) =>
              b.whereIndex("idx_form_slug", (eb) => eb("slug", "=", slug)),
            ),
          )
          .transformRetrieve(([row]) => (row ? { rowId: row.id, form: asExternalForm(row) } : null))
          .mutate(({ uow, retrieveResult: stored }) => {
            if (!stored) {
              return { success: false as const, reason: "NOT_FOUND" as const };
            }
            const { rowId, form } = stored;
            if (form.status !== "open") {
              return {
                success: false as const,
                reason: "FORM_NOT_OPEN" as const,
                status: form.status,
              };
            }
            const validation = validateData(form.dataSchema, data);
            if (!validation.success) {
              return {
                success: false as const,
                reason: "VALIDATION_ERROR" as const,
                errors: validation.error.errors,
              };
            }

            // Changes no columns, but advances the row version: nothing references the form from its
            // responses, so this is what makes a concurrent delete, close or edit conflict.
            uow.update("form", rowId, (b) => b.set({}).check());
            return {
              success: true as const,
              id: recordResponse(uow, form, validation.data, metadata),
            };
          })
          .build();
      },

      /** Static forms live in code, so there is no form row to guard against. */
      submitStaticForm: function (
        form: StaticForm,
        data: Record<string, unknown>,
        metadata: ResponseMetadata,
      ) {
        return this.serviceTx(formsSchema)
          .mutate(({ uow }) => {
            const validation = validateData(form.dataSchema, data);
            if (!validation.success) {
              return {
                success: false as const,
                reason: "VALIDATION_ERROR" as const,
                errors: validation.error.errors,
              };
            }
            return {
              success: true as const,
              id: recordResponse(uow, form, validation.data, metadata),
            };
          })
          .build();
      },

      getResponse: function (id: string) {
        return this.serviceTx(formsSchema)
          .retrieve((uow) =>
            uow.findFirst("response", (b) => b.whereIndex("primary", (eb) => eb("id", "=", id))),
          )
          .transformRetrieve(([response]) => (response ? asExternalResponse(response) : null))
          .build();
      },

      listResponses: function (formId: string, options: SubmissionListOptions) {
        const effectivePageSize = options.cursor?.pageSize ?? options.pageSize;
        const effectiveSortOrder = options.cursor?.orderDirection ?? options.sortOrder;

        return this.serviceTx(formsSchema)
          .retrieve((uow) =>
            uow.findWithCursor("response", (b) => {
              const query = b
                .whereIndex(FORM_RESPONSE_PAGINATION_INDEX_NAME, (eb) => eb("formId", "=", formId))
                .orderByIndex(FORM_RESPONSE_PAGINATION_INDEX_NAME, effectiveSortOrder)
                .pageSize(effectivePageSize);

              return options.cursor ? query.after(options.cursor) : query;
            }),
          )
          .transformRetrieve(([responses]) => ({
            submissions: responses.items.map(asExternalResponse),
            cursor: responses.cursor,
            hasNextPage: responses.hasNextPage,
          }))
          .build();
      },

      deleteResponse: function (id: string) {
        return this.serviceTx(formsSchema)
          .mutate(({ uow }) => {
            uow.delete("response", id);
          })
          .build();
      },
    }),
  )
  .build();
