import { DEFAULT_IMAGE_LIMITS, type ImageProcessor } from "@earendil-works/pi-durable/tools";
import { ACTION_HINTS } from "@leyway/api/v0/shared/action-hints";
import { BACKOFFICE_PERMISSION } from "@leyway/api/v0/shared/permissions";
import { pathInputSchema } from "@leyway/api/v0/state";
import { z } from "zod";

import type { ImageContent } from "@earendil-works/pi-ai";

import { BackofficeOperationError } from "@/backoffice-runtime/operation-error";
import {
  StateFileReadLimitError,
  type BackofficeStateBackend,
} from "@/fragno/codemode/state-backend";
import { base64ToBytes } from "@/lib/base64";
import { rasterImageContentType } from "@/lib/raster-image-content-type";
import { inspectRasterImage } from "@/lib/raster-image-structure";

import {
  defineBackofficeRuntimeTool,
  defineBackofficeRuntimeToolFamily,
  type BackofficeToolContext,
} from "../runtime-tools";

type ViewableImageType = "image/png" | "image/jpeg" | "image/webp";
type ImageSize = { width: number; height: number };

/** An image file as it is in state, before it is fitted for the model. */
type SourceImage = { bytes: Uint8Array; mimeType: ViewableImageType };

/** What the model sees of a viewed image, and the size it had before it was scaled down. */
type ViewedImage = { mimeType: ViewableImageType; resizedFrom: ImageSize | null } & ImageSize;

/**
 * An agent's image processing, one image at a time across all of its programs: its Durable
 * Object holds one source image and its decoding at once, and programs waiting hold only paths.
 */
export type ImageQueue = {
  run<T>(work: (processor: ImageProcessor) => Promise<T>): Promise<T>;
};

export function createImageQueue(processor: ImageProcessor): ImageQueue {
  let previous: Promise<unknown> = Promise.resolve();
  return {
    run: (work) => {
      const turn = previous.then(() => work(processor));
      previous = turn.catch(() => {});
      return turn;
    },
  };
}

/** Takes the images an agent's program views, for the model to see with the program's output. */
export type ImageViewer = {
  /**
   * Fits the image `read` returns into what the program's images have left, and views it. Calls
   * beyond the limits fail before they read anything.
   */
  view(path: string, read: () => Promise<SourceImage>): Promise<ViewedImage>;
};

type ImageViewerToolContext = BackofficeToolContext<{
  state?: BackofficeStateBackend;
  imageViewer?: ImageViewer;
}>;

// A tool result is stored as one Durable Object SQLite row, which Cloudflare caps at 2 MB (local
// workerd does not enforce it). Its images share what the result's text and details leave.
const VIEWED_IMAGES_BASE64_BYTES = 1_500_000;
// A viewed image stays in the conversation, so every later request pays its tokens again.
const MAX_VIEWED_IMAGES = 8;
// What a view reads of a file before it is fitted; a 12-megapixel phone photo is 3 to 6 MB.
const MAX_SOURCE_FILE_BYTES = 10 * 1024 * 1024;
// Fitting runs in the agent's Durable Object, whose isolate has 128 MB, and decoding costs memory
// by pixels, not bytes: a small file can hold a huge image. pi-images streams PNG and scales JPEG
// as it decodes (a 4096×4096 interlaced PNG, decoded whole, peaks near 52 MiB), but decodes WebP
// whole (a 12-megapixel lossless WebP peaks near 92 MiB).
const MAX_SOURCE_PIXELS: Record<ViewableImageType, number> = {
  "image/png": 4096 * 4096,
  "image/jpeg": 4096 * 4096,
  "image/webp": 6_000_000,
};

function sharedBytesLimitError() {
  return new BackofficeOperationError(
    "invalid_request",
    `STATE_VIEW_IMAGE_LIMIT: The images one program views share ${VIEWED_IMAGES_BASE64_BYTES} bytes of base64; view the rest in another program.`,
  );
}

/**
 * The images one program views, within what a single tool result can carry; `queue` fits them, or
 * is null where the runtime cannot.
 */
export function createViewedImages(queue: ImageQueue | null): {
  viewer: ImageViewer;
  images: ImageContent[];
} {
  const images: ImageContent[] = [];
  let base64Bytes = 0;
  // Views waiting in the queue hold places too, so a program viewing in parallel reads at most
  // the limit.
  let queued = 0;

  async function view(
    processor: ImageProcessor,
    path: string,
    read: () => Promise<SourceImage>,
  ): Promise<ViewedImage> {
    const maxBytes = VIEWED_IMAGES_BASE64_BYTES - base64Bytes;
    if (maxBytes === 0) {
      throw sharedBytesLimitError();
    }
    const source = await read();
    const prepared = await processor.prepare(source.bytes, source.mimeType, {
      ...DEFAULT_IMAGE_LIMITS,
      maxBytes,
    });
    if (prepared === undefined) {
      throw new BackofficeOperationError(
        "invalid_request",
        `STATE_VIEW_IMAGE_INVALID: ${path} could not be decoded, or not made small enough to show beside the images this program viewed.`,
      );
    }
    // pi-images encodes PNG or JPEG, or returns the PNG, JPEG, or WebP it was given.
    const mimeType = prepared.mimeType as ViewableImageType;
    // The model sees the prepared image, which an EXIF orientation may have turned without
    // scaling it, so its size is read from it rather than from the source.
    const size = inspectRasterImage(base64ToBytes(prepared.data), mimeType);
    if (size === null) {
      throw new Error(`pi-images prepared ${path} as a ${mimeType} without a readable size.`);
    }
    base64Bytes += prepared.data.length;
    images.push({ type: "image", data: prepared.data, mimeType });
    return { mimeType, ...size, resizedFrom: prepared.resized?.from ?? null };
  }

  return {
    images,
    viewer: {
      view: async (path, read) => {
        if (queue === null) {
          throw new BackofficeOperationError(
            "invalid_request",
            "STATE_VIEW_IMAGE_UNSUPPORTED: This runtime cannot show images to agents.",
          );
        }
        if (images.length + queued === MAX_VIEWED_IMAGES) {
          throw new BackofficeOperationError(
            "invalid_request",
            `STATE_VIEW_IMAGE_LIMIT: A program can view at most ${MAX_VIEWED_IMAGES} images; view the rest in another program.`,
          );
        }
        queued += 1;
        try {
          return await queue.run((processor) => view(processor, path, read));
        } finally {
          queued -= 1;
        }
      },
    },
  };
}

async function readSourceImage(state: BackofficeStateBackend, path: string): Promise<SourceImage> {
  let bytes: Uint8Array;
  try {
    bytes = await state.readFileBytes(path, MAX_SOURCE_FILE_BYTES);
  } catch (error) {
    if (!(error instanceof StateFileReadLimitError)) {
      throw error;
    }
    throw new BackofficeOperationError(
      "invalid_request",
      `STATE_VIEW_IMAGE_TOO_LARGE: ${path} exceeds ${MAX_SOURCE_FILE_BYTES} bytes, the most a program can view. Capture a smaller viewport or clip, or save it as JPEG.`,
    );
  }
  const mimeType = rasterImageContentType(bytes);
  if (mimeType === null || mimeType === "image/gif") {
    throw new BackofficeOperationError(
      "invalid_request",
      `STATE_VIEW_IMAGE_INVALID: ${path} must contain a PNG, JPEG, or WebP image.`,
    );
  }
  // The header says how large the image decodes, before anything decodes it.
  const size = inspectRasterImage(bytes, mimeType);
  if (size === null) {
    throw new BackofficeOperationError(
      "invalid_request",
      `STATE_VIEW_IMAGE_INVALID: ${path} is not a complete ${mimeType} image; it is cut short or damaged.`,
    );
  }
  if (size.width * size.height > MAX_SOURCE_PIXELS[mimeType]) {
    throw new BackofficeOperationError(
      "invalid_request",
      `STATE_VIEW_IMAGE_TOO_LARGE: ${path} is ${size.width}×${size.height} pixels; a ${mimeType} you view has at most ${MAX_SOURCE_PIXELS[mimeType]} pixels. Capture a smaller viewport or clip.`,
    );
  }
  return { bytes, mimeType };
}

const viewImageTool = defineBackofficeRuntimeTool({
  id: "state.viewImage",
  namespace: "state",
  name: "viewImage",
  activity: { label: "View image", target: (input) => input.path },
  description: `Look at a PNG, JPEG, or WebP image in state yourself: it follows the program's output in your tool result. Only agents can view images. One larger than ${DEFAULT_IMAGE_LIMITS.maxWidth}×${DEFAULT_IMAGE_LIMITS.maxHeight} pixels, or than the bytes the program's earlier views left, is scaled down, and \`resizedFrom\` gives its size before, to map coordinates back. One program views at most ${MAX_VIEWED_IMAGES} images.`,
  hints: ACTION_HINTS.reads,
  requiredPermissions: [BACKOFFICE_PERMISSION.upload.read],
  inputSchema: pathInputSchema,
  outputSchema: z.object({
    mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
    width: z.number().int(),
    height: z.number().int(),
    resizedFrom: z.object({ width: z.number().int(), height: z.number().int() }).nullable(),
  }),
  execute: async ({ path }, context: ImageViewerToolContext) => {
    const { state, imageViewer } = context.runtimes;
    if (!state || !imageViewer) {
      throw new Error("Viewing images is only available to agents.");
    }
    return await imageViewer.view(path, () => readSourceImage(state, path));
  },
});

export const imageViewerToolFamily = defineBackofficeRuntimeToolFamily<ImageViewerToolContext>({
  namespace: "state",
  tools: [viewImageTool],
  isAvailable: (context) => Boolean(context.runtimes.state && context.runtimes.imageViewer),
});
