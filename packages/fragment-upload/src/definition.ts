import { defineFragment } from "@fragno-dev/core";
import { withDatabase } from "@fragno-dev/db";

import type {
  FileHookPayload,
  TextIndexHookPayload,
  UploadFragmentConfig,
  UploadTimeoutPayload,
} from "./config";
import { uploadSchema } from "./schema";
import type { UploadHooks } from "./services/context";
import { createFileServices } from "./services/files";
import { createUploadServices } from "./services/uploads";
import { buildTextFilter, TEXT_FILTER_VERSION } from "./text-filter";
import { shouldIndexContentType } from "./text-index";
import type { UploadStatus } from "./types";

export const uploadFragmentDefinition = defineFragment<UploadFragmentConfig>("upload")
  .extend(withDatabase(uploadSchema))
  .provideHooks(({ defineHook, config }) => {
    return {
      onFileReady: defineHook(async function (payload: FileHookPayload) {
        await config.onFileReady?.(payload, this.idempotencyKey);
      }),
      /**
       * Brings a file's text filter in line with the file as it is now, whichever write or delete
       * requested it, in one row write. It also requests the next document whose filter is
       * missing or built by an older version, so filters from before an upgrade are rebuilt one
       * after another, while search scans their files. With indexing disabled, it still removes the
       * document of a file that is gone.
       */
      onFileTextIndexRequested: defineHook(async function (payload: TextIndexHookPayload) {
        const { fileKey, objectKey } = payload;

        await this.handlerTx()
          .retrieve(({ forSchema }) =>
            forSchema(uploadSchema)
              .findFirst("file", (b) =>
                b.whereIndex("idx_file_key", (eb) => eb("key", "=", fileKey)),
              )
              // Read on its own: a join would carry the body hex-encoded inside JSON, twice its
              // size, past the database's limit on one value for the largest files.
              .findFirst("storage_object", (b) =>
                b.whereIndex("idx_storage_object_key", (eb) => eb("storageKey", "=", objectKey)),
              )
              .findFirst("file_text_document", (b) =>
                b
                  .whereIndex("idx_file_text_document_key", (eb) => eb("key", "=", fileKey))
                  .select(["id", "objectKey", "filterVersion"]),
              )
              // Two, in case one is this file's own document.
              .find("file_text_document", (b) =>
                b
                  .whereIndex("idx_file_text_document_filter_version_key", (eb) =>
                    eb("filterVersion", "<", TEXT_FILTER_VERSION),
                  )
                  .select(["key", "objectKey"])
                  .pageSize(2),
              ),
          )
          .mutate(({ forSchema, retrieveResult: [file, object, document, stale] }) => {
            // A later write published other content, and the run it requested takes over.
            if (file && file.objectKey !== objectKey) {
              return;
            }
            const uow = forSchema(uploadSchema, {} as UploadHooks);
            // Requested before this run settles its own document, however it does, so the rebuild
            // goes on past a document that it deletes rather than rebuilds.
            const next = stale.find((candidate) => candidate.key !== fileKey);
            if (next && config.textIndex?.enabled) {
              uow.triggerHook("onFileTextIndexRequested", {
                fileKey: next.key,
                objectKey: next.objectKey,
              });
            }
            if (file?.status !== "ready" || !object || !shouldIndexContentType(file.contentType)) {
              if (document) {
                uow.delete("file_text_document", document.id, (b) => b.check());
              }
              return;
            }
            if (!config.textIndex?.enabled) {
              return;
            }

            if (
              document?.objectKey === objectKey &&
              document.filterVersion === TEXT_FILTER_VERSION
            ) {
              return;
            }

            // Decoded as hydration decodes it, so the filter holds the grams hydration searches.
            const { filter, sizeClass } = buildTextFilter(new TextDecoder().decode(object.body));
            const now = uow.now();
            const indexed = {
              fileId: file.id,
              objectKey,
              byteLength: file.sizeBytes,
              filter,
              filterVersion: TEXT_FILTER_VERSION,
              sizeClass,
              indexedAt: now,
              updatedAt: now,
            };
            if (document) {
              // Checked, so overlapping runs never both write: the later one retries and finds the
              // filter current.
              uow.update("file_text_document", document.id, (b) => b.set(indexed).check());
            } else {
              uow.create(
                "file_text_document",
                { key: fileKey, ...indexed },
                { retryOnUniqueConflict: ({ error }) => error.kind === "unique" },
              );
            }
          })
          .execute();
      }),
      onUploadFailed: defineHook(async function (payload: FileHookPayload) {
        await config.onUploadFailed?.(payload, this.idempotencyKey);
      }),
      onFileDeleted: defineHook(async function (payload: FileHookPayload) {
        const objectKey = payload.objectKey;
        if (objectKey) {
          // The index hook finds the file gone and deletes its document.
          await this.handlerTx()
            .mutate(({ forSchema }) => {
              forSchema(uploadSchema, {} as UploadHooks).triggerHook("onFileTextIndexRequested", {
                fileKey: payload.fileKey,
                objectKey,
              });
            })
            .execute();
        }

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
