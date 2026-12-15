import { escapeAttribute, unescapeAttribute } from "./xml-attribute";

/** Where a file a message carried was uploaded: the workspace, or a blob when too large for it. */
export type PiAgentAttachmentLocation =
  | { kind: "workspace"; path: string }
  | { kind: "blob"; key: string };

/** A file a message carried, uploaded before the message was sent. */
export type PiAgentAttachment = PiAgentAttachmentLocation & {
  contentType: string;
  sizeBytes: number;
};

export const PI_AGENT_MAX_ATTACHMENTS = 16;

function renderAttachment(attachment: PiAgentAttachment) {
  const location =
    attachment.kind === "workspace"
      ? `file path="${escapeAttribute(attachment.path)}"`
      : `blob key="${escapeAttribute(attachment.key)}"`;
  return `<${location} type="${escapeAttribute(attachment.contentType)}" size="${attachment.sizeBytes}"/>\n`;
}

/**
 * The scope a person had open as they wrote: its name, and the codemode expression that reaches it.
 * The agent works there by default.
 */
export type PiAgentPageScope = { label: string; context: string };

/**
 * What the agent reads for a message: its text, the scope the person wrote it from, then the files
 * it carried by path or blob key. The model sees only where the files are and reads them with its
 * tools, so a file never enters the conversation.
 */
export function renderPiAgentPrompt(
  text: string,
  attachments: readonly PiAgentAttachment[],
  pageScope: PiAgentPageScope | null,
) {
  const blocks = [
    ...(pageScope === null
      ? []
      : [
          `<backoffice-page-scope label="${escapeAttribute(pageScope.label)}" context="${escapeAttribute(pageScope.context)}"/>`,
        ]),
    ...(attachments.length === 0
      ? []
      : [
          `<backoffice-attachments>\n${attachments.map(renderAttachment).join("")}</backoffice-attachments>`,
        ]),
  ];
  return [...(text === "" ? [] : [text]), ...blocks].join("\n\n");
}

const PAGE_SCOPE_PATTERN = /(?:^|\n\n)<backoffice-page-scope label="[^"]*" context="[^"]*"\/>$/u;

const ATTACHMENTS_PATTERN =
  /(?:^|\n\n)<backoffice-attachments>\n((?:<(?:file path|blob key)="[^"]*" type="[^"]*" size="\d+"\/>\n)+)<\/backoffice-attachments>$/u;
const ATTACHMENT_PATTERN = /<(file path|blob key)="([^"]*)" type="([^"]*)" size="(\d+)"\/>/gu;

/**
 * A message's text and the files it carried; the scope it was written from is for the agent alone.
 * Typing the blocks by hand only restyles the typist's own message, like a notification request.
 */
export function parsePiAgentPrompt(prompt: string): {
  text: string;
  attachments: PiAgentAttachment[];
} {
  const match = ATTACHMENTS_PATTERN.exec(prompt);
  if (match === null) {
    return { text: withoutPageScope(prompt), attachments: [] };
  }
  return {
    text: withoutPageScope(prompt.slice(0, match.index)),
    attachments: [...match[1].matchAll(ATTACHMENT_PATTERN)].map(
      ([, location, name, contentType, size]): PiAgentAttachment => {
        const file = { contentType: unescapeAttribute(contentType), sizeBytes: Number(size) };
        return location === "file path"
          ? { ...file, kind: "workspace", path: unescapeAttribute(name) }
          : { ...file, kind: "blob", key: unescapeAttribute(name) };
      },
    ),
  };
}

function withoutPageScope(text: string) {
  const match = PAGE_SCOPE_PATTERN.exec(text);
  return match === null ? text : text.slice(0, match.index);
}
