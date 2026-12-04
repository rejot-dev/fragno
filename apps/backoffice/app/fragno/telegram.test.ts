import { describe, expect, test } from "vitest";

import { UNALLOCATED } from "@fragno-dev/backoffice-api/v0/shared/allocation";

import { buildTelegramAutomationEvent } from "./telegram";

describe("buildTelegramAutomationEvent", () => {
  test("accepts serialized hook payload dates", () => {
    const event = buildTelegramAutomationEvent(
      { kind: "org", orgId: "org-1", jurisdiction: null },
      {
        updateId: 42,
        updateType: "message",
        messageId: "chat-1:10",
        chatId: "chat-1",
        fromUserId: "user-1",
        senderChatId: null,
        text: "/start",
        attachments: [],
        commandName: "start",
        sentAt: "2026-03-17T14:30:29.074Z",
        editedAt: null,
      },
    );

    expect(event).toEqual({
      id: "telegram:org:org-1:42:chat-1:10",
      scopeRestriction: null,
      allocation: UNALLOCATED,
      scope: { kind: "org", orgId: "org-1", jurisdiction: null },
      source: "telegram",
      eventType: "message.received",
      occurredAt: "2026-03-17T14:30:29.074Z",
      sequence: null,
      payload: {
        messageId: "chat-1:10",
        chatId: "chat-1",
        fromUserId: "user-1",
        text: "/start",
      },
      actors: {
        initiator: {
          scope: "external",
          source: "telegram",
          type: "user",
          id: "user-1",
          role: "initiator",
        },
        principal: null,
        delegation: [],
      },
      causation: { kind: "origin" },
    });
  });

  test("includes attachments when present", () => {
    const event = buildTelegramAutomationEvent(
      { kind: "org", orgId: "org-1", jurisdiction: null },
      {
        updateId: 43,
        updateType: "message",
        messageId: "chat-1:11",
        chatId: "chat-1",
        fromUserId: "user-1",
        senderChatId: null,
        text: null,
        attachments: [
          {
            kind: "voice",
            fileId: "voice-file-1",
            fileUniqueId: "voice-unique-1",
            duration: 3,
          },
        ],
        commandName: null,
        sentAt: "2026-03-17T14:30:29.074Z",
        editedAt: null,
      },
    );

    expect(event.payload).toEqual({
      messageId: "chat-1:11",
      chatId: "chat-1",
      fromUserId: "user-1",
      text: null,
      attachments: [
        {
          kind: "voice",
          fileId: "voice-file-1",
          fileUniqueId: "voice-unique-1",
          duration: 3,
        },
      ],
    });
  });
});
