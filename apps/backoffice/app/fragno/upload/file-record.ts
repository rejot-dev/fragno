import type { UploadChecksum } from "@fragno-dev/upload";

export type UploadFileRecord = {
  fileKey: string;
  revision?: number;
  status: string;
  uploaderId?: string | null;
  uploadId?: string | null;
  sizeBytes: number;
  filename: string;
  contentType: string;
  checksum?: UploadChecksum | null;
  tags?: string[];
  metadata?: Record<string, unknown> | null;
  visibility?: string | null;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  deletedAt?: string | Date | null;
};

/** A file the Upload replica holds as ready, whose row always records when it was created. */
export type ReadyUploadFile = UploadFileRecord & { createdAt: Date };
