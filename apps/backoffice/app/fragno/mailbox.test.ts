import { assert, describe, test } from "vitest";

import { receivedEmailSenderVerified } from "./mailbox";

describe("receivedEmailSenderVerified", () => {
  test("trusts a DKIM signature by the From domain or a DMARC pass", () => {
    assert(receivedEmailSenderVerified({ spf: "fail", dkim: "pass", dmarc: "gray" }));
    assert(receivedEmailSenderVerified({ spf: "pass", dkim: "gray", dmarc: "pass" }));
  });

  test("does not trust SPF alone, which checks the envelope sender", () => {
    assert(!receivedEmailSenderVerified({ spf: "pass", dkim: "gray", dmarc: "gray" }));
  });

  test("does not trust a forged sender or email without results", () => {
    assert(!receivedEmailSenderVerified({ spf: "fail", dkim: "fail", dmarc: "fail" }));
    assert(!receivedEmailSenderVerified({ spf: "unknown", dkim: "unknown", dmarc: "unknown" }));
    assert(!receivedEmailSenderVerified(null));
  });
});
