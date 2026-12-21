import type { PiAgentAttachment } from "@leyway/api/v0/pi-conversation/prompt-attachments";
import { agentAttachmentsKeyPrefix, workspacePath } from "@leyway/api/v0/shared/file-system";
import * as Crypto from "expo-crypto";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

import type { Session } from "./session";

/**
 * Photos a message carries. As in the web chat, a file is uploaded to the scope's workspace before
 * its message is sent, and the message only names where it is: the assistant reads it with its
 * tools. A workspace file holds under 2 MB and travels as base64 inside JSON, so a photo is scaled
 * down and saved as a JPEG first, which is also all a model reads of it.
 */

/** A photo waiting in the composer: where it is on the phone, and its bytes, ready to upload. */
export type Photo = { id: string; uri: string; base64: string };

// The longer edge of an uploaded photo, in pixels.
const maxEdge = 1600;
const jpegQuality = 0.7;

async function prepare(asset: ImagePicker.ImagePickerAsset): Promise<Photo> {
  const image = ImageManipulator.manipulate(asset.uri);
  // Only ever scaled down, along its longer edge; the other follows.
  if (Math.max(asset.width, asset.height) > maxEdge) {
    image.resize(asset.width >= asset.height ? { width: maxEdge } : { height: maxEdge });
  }
  const saved = await (
    await image.renderAsync()
  ).saveAsync({ format: SaveFormat.JPEG, compress: jpegQuality, base64: true });
  if (saved.base64 === undefined) {
    throw new Error("The photo could not be read.");
  }
  return { id: Crypto.randomUUID(), uri: saved.uri, base64: saved.base64 };
}

/** A photo taken now with the camera; none when the person backs out. */
export async function takePhoto(): Promise<Photo[]> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    throw new Error("Taking a photo needs camera access. Allow it for Leyway in Settings.");
  }
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"] });
  return await Promise.all((result.assets ?? []).map(prepare));
}

/** Up to `limit` photos chosen from the person's library; none when they back out. */
export async function choosePhotos(limit: number): Promise<Photo[]> {
  // The system's picker shows the library itself, so the app needs no access to it.
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: true,
    selectionLimit: limit,
  });
  return await Promise.all((result.assets ?? []).map(prepare));
}

/** Uploads a photo where the agent's messages keep their files, and says where it is. */
export async function uploadPhoto(
  session: Session,
  agentName: string,
  photo: Photo,
): Promise<PiAgentAttachment> {
  const path = workspacePath(
    `${agentAttachmentsKeyPrefix(agentName)}${Crypto.randomUUID()}/photo.jpg`,
  );
  await (
    await session.api()
  ).call(session.scope, "state.writeFileBytes", { path, content: photo.base64 });
  const padding = photo.base64.endsWith("==") ? 2 : photo.base64.endsWith("=") ? 1 : 0;
  return {
    kind: "workspace",
    path,
    contentType: "image/jpeg",
    sizeBytes: (photo.base64.length / 4) * 3 - padding,
  };
}

// What an image's file name says it is; anything else is taken for the JPEG a sent photo is.
const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

// An image read once is kept, however often its message scrolls into view: a sent photo never
// changes, and one the assistant shows is shown as it was when first read.
const workspaceImages = new Map<string, Promise<string>>();

/** An image in the person's workspace as an image address, such as a sent photo or a chart. */
export function readWorkspaceImage(session: Session, path: string): Promise<string> {
  const key = JSON.stringify([session.baseUrl, session.scope, path]);
  const type = IMAGE_TYPES[path.split(".").at(-1)?.toLowerCase() ?? ""] ?? "image/jpeg";
  let read = workspaceImages.get(key);
  if (read === undefined) {
    read = session
      .api()
      .then((api) => api.call(session.scope, "state.readFileBytes", { path }))
      .then((base64) => `data:${type};base64,${base64}`);
    // A read that failed is tried again the next time the image shows.
    read.catch(() => workspaceImages.delete(key));
    workspaceImages.set(key, read);
  }
  return read;
}
