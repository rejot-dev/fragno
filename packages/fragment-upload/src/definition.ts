import { defineFragment } from "@fragno-dev/core";
import { withDatabase } from "@fragno-dev/db";

import type { FileHookPayload, UploadFragmentConfig, UploadTimeoutPayload } from "./config";
import { uploadSchema } from "./schema";
import type { UploadHooks } from "./services/context";
import { createFileServices } from "./services/files";
import { createUploadServices } from "./services/uploads";
import { buildTextIndex, shouldIndexContentType, textIndexMaxTerms } from "./text-index";
import type { UploadStatus } from "./types";

export const uploadFragmentDefinition = defineFragment<UploadFragmentConfig>("upload")
  .extend(withDatabase(uploadSchema))
  .provideHooks(({ defineHook, config }) => {
    return {
      onFileReady: defineHook(async function (payload: FileHookPayload) {
        await config.onFileReady?.(payload, this.idempotencyKey);
      }),
      /**
       * Brings a file's text index in line with the file as it is now, whichever write or delete
       * requested it. One run deletes at most `maxTerms` + 1 term rows and writes at most
       * `maxTerms`; an older, larger index is deleted over several runs, while search scans the
       * file. With indexing disabled, it still removes the index of a file that is gone.
       */
      onFileTextIndexRequested: defineHook(async function (payload: FileHookPayload) {
        const objectKey = payload.objectKey;
        if (!objectKey) {
          return;
        }
        const textIndex = config.textIndex ?? {};
        const maxTerms = textIndexMaxTerms(textIndex);

        await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(uploadSchema)
              .findFirst("file", (b) =>
                b.whereIndex("idx_file_key", (eb) => eb("key", "=", payload.fileKey)),
              )
              // Read on its own: a join would carry the body hex-encoded inside JSON, twice its
              // size, past the database's limit on one value for the largest files.
              .findFirst("storage_object", (b) =>
                b.whereIndex("idx_storage_object_key", (eb) => eb("storageKey", "=", objectKey)),
              )
              .findFirst("file_text_document", (b) =>
                b
                  .whereIndex("idx_file_text_document_key", (eb) => eb("key", "=", payload.fileKey))
                  .joinMany("terms", "file_text_term", (term) =>
                    term
                      .onIndex("idx_file_text_term_document", (eb) =>
                        eb("documentId", "=", eb.parent("id")),
                      )
                      .select(["id", "term", "count"])
                      .pageSize(maxTerms + 1),
                  ),
              ),
          )
          .mutate(({ forSchema, retrieveResult: [file, object, document] }) => {
            // A later write published other content, and the run it requested takes over, from
            // wherever this one left the index.
            if (file && file.objectKey !== objectKey) {
              return;
            }
            const uow = forSchema(uploadSchema, {} as UploadHooks);
            const content =
              file?.status === "ready" && object && shouldIndexContentType(file.contentType)
                ? { file, body: object.body }
                : null;
            if (content && !textIndex.enabled) {
              return;
            }
            const now = uow.now();

            // More rows than one run deletes and writes: an index from before the limit. Delete a
            // page, let search scan the file meanwhile, and continue in another run.
            if (document && document.terms.length > maxTerms) {
              uow.deleteMany(
                "file_text_term",
                document.terms.map((term) => term.id),
              );
              // Checked, like every write to the document, so overlapping runs never apply a diff
              // to terms another run has changed: the later one retries against fresh state.
              uow.update("file_text_document", document.id, (b) =>
                b
                  .set({
                    indexState: "unindexed",
                    ...(content
                      ? { objectKey: content.file.objectKey, byteLength: content.file.sizeBytes }
                      : {}),
                    updatedAt: now,
                  })
                  .check(),
              );
              uow.triggerHook("onFileTextIndexRequested", payload);
              return;
            }

            const oldTerms = new Map(document?.terms.map((term) => [term.term, term]));
            if (!content) {
              if (document) {
                uow.deleteMany(
                  "file_text_term",
                  document.terms.map((term) => term.id),
                );
                uow.delete("file_text_document", document.id, (b) => b.check());
              }
              return;
            }

            const index = buildTextIndex(content.body, textIndex);
            const indexState = index.termCounts ? "indexed" : "unindexed";
            if (
              document?.contentHash === index.contentHash &&
              document.objectKey === content.file.objectKey &&
              document.indexState === indexState &&
              // An unindexed document keeps no terms; delete what an older index left.
              (index.termCounts || document.terms.length === 0)
            ) {
              return;
            }

            const indexed = {
              fileId: content.file.id,
              objectKey: content.file.objectKey,
              contentHash: index.contentHash,
              byteLength: BigInt(index.byteLength),
              indexState,
              indexedAt: now,
              updatedAt: now,
            };
            const documentId = document
              ? document.id
              : uow.create(
                  "file_text_document",
                  { key: content.file.key, ...indexed },
                  // Retrying reads the document an overlapping run created, and diffs against it.
                  { retryOnUniqueConflict: ({ error }) => error.kind === "unique" },
                );
            if (document) {
              uow.update("file_text_document", document.id, (b) => b.set(indexed).check());
            }

            // Writes only the terms that changed, so an edit costs about as much as it changes.
            const newCounts = index.termCounts ?? new Map<string, number>();
            const removed = [];
            for (const [term, old] of oldTerms) {
              const count = newCounts.get(term);
              if (count === undefined) {
                removed.push(old.id);
              } else if (count !== old.count) {
                uow.update("file_text_term", old.id, (b) => b.set({ count }));
              }
            }
            uow.deleteMany("file_text_term", removed);
            for (const [term, count] of newCounts) {
              if (!oldTerms.has(term)) {
                // Search no longer reads positions; the column stays, since dropping it would
                // rewrite every term row when the schema migrates.
                uow.create("file_text_term", {
                  documentId,
                  key: content.file.key,
                  term,
                  positions: [],
                  count,
                });
              }
            }
          })
          .execute();
      }),
      onUploadFailed: defineHook(async function (payload: FileHookPayload) {
        await config.onUploadFailed?.(payload, this.idempotencyKey);
      }),
      onFileDeleted: defineHook(async function (payload: FileHookPayload) {
        // The index hook removes the deleted file's index, in as many runs as its size takes.
        await this.handlerTx()
          .mutate(({ forSchema }) => {
            forSchema(uploadSchema, {} as UploadHooks).triggerHook(
              "onFileTextIndexRequested",
              payload,
            );
          })
          .execute();

        await config.onFileDeleted?.(payload, this.idempotencyKey);
      }),
      onUploadTimeout: defineHook(async function (payload: UploadTimeoutPayload) {
        const result = await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(uploadSchema)
              .findFirst("upload", (b) =>
                b
                  .whereIndex("primary", (eb) => eb("id", "=", payload.uploadId))
                  .joinOne("object", "storage_object", (object) =>
                    object
                      .onIndex("idx_storage_object_key", (eb) =>
                        eb("storageKey", "=", eb.parent("objectKey")),
                      )
                      .select(["id"]),
                  ),
              )
              .findFirst("upload", (b) =>
                b.whereIndex("idx_upload_id_expiresAt", (eb) =>
                  eb.and(eb("id", "=", payload.uploadId), eb("expiresAt", "<=", eb.now())),
                ),
              ),
          )
          .mutate(({ forSchema, retrieveResult: [upload, expiredUpload] }) => {
            const status = upload?.status as UploadStatus | undefined;
            if (
              !upload ||
              !expiredUpload ||
              status === "completed" ||
              status === "aborted" ||
              status === "failed" ||
              status === "expired"
            ) {
              return { shouldNotify: false as const };
            }

            const uow = forSchema(uploadSchema);
            // Prepared content never published once its batch can no longer commit.
            if (upload.object) {
              uow.delete("storage_object", upload.object.id);
            }
            uow.update("upload", upload.id, (b) =>
              b
                .set({
                  status: "expired",
                  updatedAt: uow.now(),
                  errorCode: "UPLOAD_EXPIRED",
                  errorMessage: "Upload expired",
                })
                .check(),
            );

            return {
              shouldNotify: true as const,
              payload: {
                fileKey: upload.key,
                objectKey: upload.objectKey,
                uploadId: payload.uploadId,
                uploaderId: upload.uploaderId,
                sizeBytes: Number(upload.expectedSizeBytes),
                contentType: upload.contentType,
              },
            };
          })
          .transform(({ mutateResult }) => mutateResult)
          .execute();

        if (result.shouldNotify) {
          await config.onUploadFailed?.(result.payload, this.idempotencyKey);
        }
      }),
    };
  })
  .providesBaseService(({ defineService, config }) => {
    return defineService({
      ...createUploadServices(config),
      ...createFileServices(config),
    });
  })
  .build();
