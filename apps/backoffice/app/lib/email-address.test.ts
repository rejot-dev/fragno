import { assert, describe, test } from "vitest";

import { receivedEmailSenderAddress, receivedEmailSenderDomain } from "./email-address";

describe("receivedEmailSenderAddress", () => {
  test("reads the From address alone, lowercased, not one a display name holds", () => {
    assert(receivedEmailSenderAddress("Shop <Orders@Shop.example>") === "orders@shop.example");
    assert(
      receivedEmailSenderAddress('"billing@shop.example" <x@attacker.test>') === "x@attacker.test",
    );
    assert(receivedEmailSenderAddress("Shop <orders@>") === null);
  });
});

describe("receivedEmailSenderDomain", () => {
  test("reads the domain of the From address, lowercased", () => {
    assert(receivedEmailSenderDomain("Shop <Orders@Shop.example>") === "shop.example");
    assert(receivedEmailSenderDomain("orders@mail.shop.example") === "mail.shop.example");
  });

  test("reads the address, not a display name that looks like one", () => {
    assert(
      receivedEmailSenderDomain('"billing@shop.example" <x@attacker.test>') === "attacker.test",
    );
  });

  test("is null when From names no address", () => {
    assert(receivedEmailSenderDomain("Shop") === null);
    assert(receivedEmailSenderDomain("Shop <orders@>") === null);
  });
});
