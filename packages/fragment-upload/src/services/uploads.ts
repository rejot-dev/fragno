import type { FragnoId } from "@fragno-dev/db/schema";

import type { TypedUnitOfWork } from "@fragno-dev/db";

import { uploadExpiresInSeconds, type UploadFragmentConfig } from "../config";
import { uploadSchema } from "../schema";
import type { PreparedFileBatchEntry } from "../types";
import { assertFileSize, newObjectKey } from "./content";
import type { UploadHooks, UploadMutationUnitOfWork, UploadServiceContext } from "./context";
import { UploadServiceError } from "./errors";
import {
  assertFileWritePrecondition,
  buildUploadHookPayload,
  deleteFileContent,
  publishFileContent,
  type StoredFileRow,
  toPreparedFileWrite,
} from "./file-publication";
import { assertFileTree, findFileTree, planFileTree, type FileTreeReads } from "./file-tree";
import { resolveFileKeyInput } from "./helpers";
import {
  type CreateUploadInput,
  ensureActiveUpload,
  isTerminalUploadStatus,
  normalizeUploadInput,
  pickActiveUpload,
  type UploadRow,
  type UploadSessionSnapshot,
  type UploadSnapshot,
  toUploadSnapshot,
  uploadMetadataMatches,
} from "./upload-model";

export const MAX_PREPARED_FILE_BATCH_ENTRIES = 5_000;

type UploadWithFile = UploadSnapshot & { file: StoredFileRow | null };
/** An upload with the file it replaces and the content a failed attempt may have left. */
type UploadWithStoredContent = UploadRow & {
  file: StoredFileRow | null;
  object: { id: FragnoId } | null;
};

export const createUploadServices = (config: UploadFragmentConfig) => {
  return {
    createUploadSession: function (this: UploadServiceContext, input: CreateUploadInput) {
      const resolved = resolveFileKeyInput(input);
      const normalized = normalizeUploadInput(input);
      assertFileSize(normalized.sizeBytes, config.maxFileBytes, `File '${resolved.fileKey}'`);
      const objectKey = newObjectKey(resolved.fileKey);
      const expiresAt = new Date(Date.now() + uploadExpiresInSeconds(config) * 1000);
      return this.serviceTx(uploadSchema)
        .retrieve((uow) =>
          uow.find("upload", (b) =>
            b.whereIndex("idx_upload_key_status_expiresAt", (eb) =>
              eb.and(
                eb("key", "=", resolved.fileKey),
                eb("status", "in", ["created", "in_progress"]),
                eb("expiresAt", ">", eb.now()),
              ),
            ),
          ),
        )
        .mutate(({ uow, retrieveResult: [uploadRows] }): UploadSessionSnapshot => {
          const activeUploads = uploadRows.map(toUploadSnapshot);
          const activeUpload = pickActiveUpload(activeUploads);
          if (activeUpload) {
            if (normalized.checksum !== null && uploadMetadataMatches(activeUpload, normalized)) {
              return activeUpload;
            }

            if (!input.replaceActiveUpload) {
              throw new UploadServiceError(
                "UPLOAD_ALREADY_ACTIVE",
                "An active upload already exists for this file key.",
              );
            }

            // Active uploads hold no content yet: storing it completes or prepares them.
            for (const replaced of activeUploads) {
              uow.update("upload", replaced.id, (b) =>
                b
                  .set({
                    status: "aborted",
                    updatedAt: uow.now(),
                    errorCode: "UPLOAD_REPLACED",
                    errorMessage: "A newer upload of the same file replaced this one.",
                  })
                  .check(),
              );
              uow.triggerHook("onUploadFailed", buildUploadHookPayload(replaced));
            }
          }

          const databaseNow = uow.now();
          const uploadId = uow.create("upload", {
            key: resolved.fileKey,
            uploaderId: normalized.uploaderId,
            filename: normalized.filename,
            expectedSizeBytes: normalized.expectedSizeBytes,
            contentType: normalized.contentType,
            checksum: normalized.checksum,
            visibility: normalized.visibility,
            tags: normalized.tags,
            metadata: normalized.metadata,
            status: "created",
            publicationMode: normalized.publicationMode,
            objectKey,
            bytesUploaded: 0n,
            expiresAt,
            createdAt: databaseNow,
            updatedAt: databaseNow,
            completedAt: null,
            errorCode: null,
            errorMessage: null,
          });

          uow.triggerHook(
            "onUploadTimeout",
            {
              uploadId: uploadId.toString(),
              fileKey: resolved.fileKey,
            },
            { processAt: expiresAt },
          );

          return {
            id: uploadId,
            key: resolved.fileKey,
            status: "created",
            publicationMode: normalized.publicationMode,
            expiresAt,
          };
        })
        .build();
    },

    /**
     * Stores the upload's content and, unless the upload is part of a batch, publishes it as the
     * file in the same transaction.
     */
    /**
     * Stores an upload's content for the file `fileKey` names, which must be the upload's: a batch
     * upload's is prepared, and an immediate one's published, where the file tree allows it.
     */
    storeUploadContent: function (
      this: UploadServiceContext,
      uploadId: string,
      fileKey: string,
      content: Uint8Array,
    ) {
      // The upload's mode is known only once read, so a batch upload's place is read too, unused:
      // its commit checks it.
      const tree = planFileTree([fileKey], []);
      return this.serviceTx(uploadSchema)
        .retrieve((uow) => {
          const retrieval = uow as UploadMutationUnitOfWork;
          retrieval
            .findFirst("upload", (b) =>
              b
                .whereIndex("primary", (eb) => eb("id", "=", uploadId))
                .joinOne("file", "file", (file) =>
                  file
                    .onIndex("idx_file_key", (eb) => eb("key", "=", eb.parent("key")))
                    .joinOne("object", "storage_object", (object) =>
                      object
                        .onIndex("idx_storage_object_key", (eb) =>
                          eb("storageKey", "=", eb.parent("objectKey")),
                        )
                        .select(["id"]),
                    ),
                )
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
                eb.and(eb("id", "=", uploadId), eb("expiresAt", ">", eb.now())),
              ),
            );
          findFileTree(retrieval, tree);
          return retrieval as TypedUnitOfWork<
            typeof uploadSchema,
            [UploadWithStoredContent | null, UploadRow | null, ...FileTreeReads],
            unknown,
            UploadHooks
          >;
        })
        .mutate(({ uow, retrieveResult: [uploadRow, unexpiredUpload, ...treeReads] }) => {
          if (!uploadRow) {
            throw new UploadServiceError("UPLOAD_NOT_FOUND", "The upload does not exist.");
          }
          const { file, object, ...row } = uploadRow;
          const upload = toUploadSnapshot(row);
          if (upload.key !== fileKey) {
            throw new UploadServiceError(
              "INVALID_REQUEST",
              "The content names a file key other than its upload's.",
              { uploadId, fileKey },
            );
          }
          // A retried request finds its content already prepared.
          if (upload.status === "prepared" && upload.publicationMode === "batch") {
            return { kind: "prepared" as const, write: toPreparedFileWrite(upload) };
          }
          ensureActiveUpload(upload);
          if (!unexpiredUpload) {
            throw new UploadServiceError("UPLOAD_EXPIRED", "The upload has expired.");
          }
          if (upload.publicationMode === "immediate") {
            assertFileTree(tree, treeReads);
          }

          const sizeBytes = BigInt(content.byteLength);
          const databaseNow = uow.now();
          const stored = { body: content, contentType: upload.contentType, sizeBytes };
          // Uploads stored their content apart from completing until storage moved into this
          // transaction, so an unfinished upload may already hold content from a failed attempt.
          if (object) {
            uow.update("storage_object", object.id, (b) =>
              b.set({ ...stored, updatedAt: databaseNow }).check(),
            );
          } else {
            uow.create("storage_object", { ...stored, storageKey: upload.objectKey });
          }
          const finished = {
            bytesUploaded: sizeBytes,
            updatedAt: databaseNow,
            completedAt: databaseNow,
          };

          if (upload.publicationMode === "batch") {
            uow.update("upload", upload.id, (b) =>
              b.set({ ...finished, status: "prepared" }).check(),
            );
            return {
              kind: "prepared" as const,
              write: toPreparedFileWrite({ ...upload, bytesUploaded: sizeBytes }),
            };
          }

          uow.update("upload", upload.id, (b) =>
            b.set({ ...finished, status: "completed" }).check(),
          );
          return {
            kind: "published" as const,
            file: publishFileContent(config, uow, file, {
              ...upload,
              sizeBytes,
              uploadId: upload.id.toString(),
            }),
          };
        })
        .build();
    },

    getUpload: function (this: UploadServiceContext, uploadId: string) {
      return this.serviceTx(uploadSchema)
        .retrieve((uow) =>
          uow.findFirst("upload", (b) => b.whereIndex("primary", (eb) => eb("id", "=", uploadId))),
        )
        .transformRetrieve(([upload]) => {
          if (!upload) {
            throw new UploadServiceError("UPLOAD_NOT_FOUND", "The upload does not exist.");
          }
          return toUploadSnapshot(upload);
        })
        .build();
    },

    getPreparedUploadContent: function (this: UploadServiceContext, uploadId: string) {
      return this.serviceTx(uploadSchema)
        .retrieve((uow) =>
          uow.findFirst("upload", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", uploadId))
              .joinOne("object", "storage_object", (object) =>
                object.onIndex("idx_storage_object_key", (eb) =>
                  eb("storageKey", "=", eb.parent("objectKey")),
                ),
              ),
          ),
        )
        .transformRetrieve(([uploadRow]) => {
          if (!uploadRow) {
            throw new UploadServiceError("UPLOAD_NOT_FOUND", "The upload does not exist.");
          }
          const { object, ...row } = uploadRow;
          const upload = toUploadSnapshot(row);
          if (upload.status !== "prepared" || upload.publicationMode !== "batch") {
            throw new UploadServiceError(
              "UPLOAD_INVALID_STATE",
              "Only prepared batch uploads expose their content.",
            );
          }
          if (upload.expiresAt.getTime() <= Date.now()) {
            throw new UploadServiceError("UPLOAD_EXPIRED", "The upload has expired.");
          }
          if (!object) {
            throw new Error(`Prepared upload ${uploadId} has no stored content.`);
          }
          return { contentType: object.contentType, body: object.body };
        })
        .build();
    },

    commitPreparedFileWrites: function (
      this: UploadServiceContext,
      entries: PreparedFileBatchEntry[],
    ) {
      if (entries.length === 0 || entries.length > MAX_PREPARED_FILE_BATCH_ENTRIES) {
        throw new UploadServiceError(
          "INVALID_REQUEST",
          `Prepared file batches must contain between 1 and ${MAX_PREPARED_FILE_BATCH_ENTRIES} entries.`,
        );
      }

      const writes = entries.filter(
        (entry): entry is Extract<PreparedFileBatchEntry, { kind: "write" }> =>
          entry.kind === "write",
      );
      const deletions = entries.filter(
        (entry): entry is Extract<PreparedFileBatchEntry, { kind: "delete" }> =>
          entry.kind === "delete",
      );
      const assertions = entries.filter(
        (entry): entry is Extract<PreparedFileBatchEntry, { kind: "assert" }> =>
          entry.kind === "assert",
      );
      const uploadIds = writes.map((entry) => entry.uploadId);
      if (new Set(uploadIds).size !== uploadIds.length) {
        throw new UploadServiceError(
          "INVALID_REQUEST",
          "Prepared file batches cannot contain duplicate upload IDs.",
        );
      }

      const fileKeys = Array.from(
        new Set([...deletions, ...assertions].map((entry) => entry.fileKey)),
      );
      const tree = planFileTree(
        writes.map((entry) => entry.fileKey),
        deletions.map((entry) => entry.fileKey),
      );

      return this.serviceTx(uploadSchema)
        .retrieve((uow) => {
          const retrieval = uow as UploadMutationUnitOfWork;
          retrieval.find("upload", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "in", uploadIds))
              .joinOne("file", "file", (file) =>
                file
                  .onIndex("idx_file_key", (eb) => eb("key", "=", eb.parent("key")))
                  .joinOne("object", "storage_object", (object) =>
                    object
                      .onIndex("idx_storage_object_key", (eb) =>
                        eb("storageKey", "=", eb.parent("objectKey")),
                      )
                      .select(["id"]),
                  ),
              ),
          );
          retrieval.find("upload", (b) =>
            b.whereIndex("idx_upload_id_expiresAt", (eb) =>
              eb.and(eb("id", "in", uploadIds), eb("expiresAt", ">", eb.now())),
            ),
          );
          retrieval.find("file", (b) =>
            b
              .whereIndex("idx_file_key", (eb) => eb("key", "in", fileKeys))
              .joinOne("object", "storage_object", (object) =>
                object
                  .onIndex("idx_storage_object_key", (eb) =>
                    eb("storageKey", "=", eb.parent("objectKey")),
                  )
                  .select(["id"]),
              ),
          );
          findFileTree(retrieval, tree);
          return retrieval as TypedUnitOfWork<
            typeof uploadSchema,
            [UploadWithFile[], UploadSnapshot[], StoredFileRow[], ...FileTreeReads],
            unknown,
            UploadHooks
          >;
        })
        .mutate(({ uow, retrieveResult: [uploads, unexpiredUploads, files, ...treeReads] }) => {
          const mutation = uow as UploadMutationUnitOfWork;
          const unexpiredUploadIds = new Set(
            unexpiredUploads.map((upload) => upload.id.toString()),
          );
          const uploadsById = new Map(uploads.map((upload) => [upload.id.toString(), upload]));
          const filesByKey = new Map([
            ...uploads.flatMap((upload) =>
              upload.file ? [[upload.file.key, upload.file] as const] : [],
            ),
            ...files.map((file) => [file.key, file] as const),
          ]);

          const mutationDestinations = new Set<string>();
          const plans = writes.map((entry) => {
            const upload = uploadsById.get(entry.uploadId);
            if (!upload) {
              throw new UploadServiceError(
                "UPLOAD_NOT_FOUND",
                "The prepared upload does not exist.",
                { uploadId: entry.uploadId },
              );
            }

            if (upload.key !== entry.fileKey) {
              throw new UploadServiceError(
                "INVALID_REQUEST",
                "A prepared write names a file key other than its upload's.",
                { uploadId: entry.uploadId, fileKey: entry.fileKey },
              );
            }
            if (mutationDestinations.has(upload.key)) {
              throw new UploadServiceError(
                "INVALID_REQUEST",
                "Prepared file batches cannot contain duplicate mutation destinations.",
                {
                  uploadId: entry.uploadId,
                  fileKey: upload.key,
                },
              );
            }
            mutationDestinations.add(upload.key);
            const file = upload.file ?? filesByKey.get(upload.key) ?? null;

            if (upload.status === "completed") {
              if (file?.status !== "ready" || file.objectKey !== upload.objectKey) {
                throw new UploadServiceError(
                  "UPLOAD_INVALID_STATE",
                  "The completed upload no longer publishes its expected content.",
                  {
                    uploadId: entry.uploadId,
                    fileKey: upload.key,
                  },
                );
              }
              return { upload, file, alreadyCommitted: true as const };
            }
            if (upload.status === "expired" || !unexpiredUploadIds.has(entry.uploadId)) {
              throw new UploadServiceError("UPLOAD_EXPIRED", "The prepared upload has expired.", {
                uploadId: entry.uploadId,
                fileKey: upload.key,
              });
            }
            if (upload.status !== "prepared") {
              throw new UploadServiceError(
                "UPLOAD_INVALID_STATE",
                `Uploads in the '${upload.status}' state cannot be committed as prepared files.`,
                {
                  uploadId: entry.uploadId,
                  fileKey: upload.key,
                },
              );
            }

            assertFileWritePrecondition(file, entry.precondition, {
              uploadId: entry.uploadId,
              fileKey: upload.key,
            });
            return { upload, file, alreadyCommitted: false as const };
          });

          const deletionPlans = deletions.map((entry) => {
            if (mutationDestinations.has(entry.fileKey)) {
              throw new UploadServiceError(
                "INVALID_REQUEST",
                "Prepared file batches cannot contain duplicate mutation destinations.",
                { fileKey: entry.fileKey },
              );
            }
            mutationDestinations.add(entry.fileKey);

            const file = filesByKey.get(entry.fileKey) ?? null;
            if (file?.status === "deleted" && file.id.version === entry.precondition.revision + 1) {
              return { file, alreadyDeleted: true as const };
            }

            assertFileWritePrecondition(file, entry.precondition, {
              fileKey: entry.fileKey,
            });
            return { file: file, alreadyDeleted: false as const };
          });

          for (const assertion of assertions) {
            const file = filesByKey.get(assertion.fileKey) ?? null;
            assertFileWritePrecondition(file, assertion.precondition, {
              fileKey: assertion.fileKey,
            });
            if (file) {
              mutation.check("file", file.id);
            } else {
              mutation.checkAbsent("file", "idx_file_key", {
                key: assertion.fileKey,
              });
            }
          }

          assertFileTree(tree, treeReads);

          const databaseNow = mutation.now();
          const writtenFiles = plans.map((plan) => {
            if (plan.alreadyCommitted) {
              mutation.check("upload", plan.upload.id);
              mutation.check("file", plan.file.id);
              const { object: _object, ...file } = plan.file;
              return { ...file, revision: plan.file.id.version };
            }

            mutation.update("upload", plan.upload.id, (b) =>
              b.set({ status: "completed", updatedAt: databaseNow }).check(),
            );
            return publishFileContent(config, mutation, plan.file, {
              ...plan.upload,
              sizeBytes: plan.upload.bytesUploaded,
              uploadId: plan.upload.id.toString(),
            });
          });
          const deletedFiles = deletionPlans.map((plan) => {
            if (plan.alreadyDeleted) {
              mutation.check("file", plan.file.id);
              const { object: _object, ...file } = plan.file;
              return { ...file, revision: plan.file.id.version };
            }
            return deleteFileContent(mutation, plan.file);
          });

          return { files: [...writtenFiles, ...deletedFiles] };
        })
        .build();
    },

    markUploadAborted: function (this: UploadServiceContext, uploadId: string) {
      return this.serviceTx(uploadSchema)
        .retrieve((uow) =>
          uow.findFirst("upload", (b) =>
            b
              .whereIndex("primary", (eb) => eb("id", "=", uploadId))
              .joinOne("object", "storage_object", (object) =>
                object
                  .onIndex("idx_storage_object_key", (eb) =>
                    eb("storageKey", "=", eb.parent("objectKey")),
                  )
                  .select(["id"]),
              ),
          ),
        )
        .mutate(({ uow, retrieveResult: [uploadRow] }) => {
          if (!uploadRow) {
            throw new UploadServiceError("UPLOAD_NOT_FOUND", "The upload does not exist.");
          }

          const { object, ...row } = uploadRow;
          const upload = toUploadSnapshot(row);
          if (isTerminalUploadStatus(upload.status)) {
            throw new UploadServiceError(
              "UPLOAD_INVALID_STATE",
              `Uploads in the '${upload.status}' state cannot be aborted.`,
            );
          }

          uow.update("upload", upload.id, (b) =>
            b
              .set({
                status: "aborted",
                updatedAt: uow.now(),
                errorCode: "UPLOAD_ABORTED",
              })
              .check(),
          );
          // Only prepared uploads hold content.
          if (object) {
            uow.delete("storage_object", object.id);
          }
          uow.triggerHook("onUploadFailed", buildUploadHookPayload(upload));

          return { status: "aborted" as const };
        })
        .build();
    },
  };
};
