/** The mailbox of a From header such as `Shop <orders@shop.example>`, lowercased. */
export function senderMailbox(from: string): string {
  return (/<([^<>]+)>\s*$/u.exec(from)?.[1] ?? from).trim().toLowerCase();
}

/** A From header's address, lowercased; null when it names no address. */
export function receivedEmailSenderAddress(from: string): string | null {
  const mailbox = senderMailbox(from);
  const at = mailbox.lastIndexOf("@");
  return at > 0 && at < mailbox.length - 1 ? mailbox : null;
}

/** The domain of a From header's mailbox, lowercased; null when it names no address. */
export function receivedEmailSenderDomain(from: string): string | null {
  const address = receivedEmailSenderAddress(from);
  return address === null ? null : address.slice(address.lastIndexOf("@") + 1);
}
