/** OOMOL signs `"<t>.<raw body>"` and refuses nothing older than five minutes itself, so we do. */
const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Whether `x-oo-signature` (`t=<unix seconds>,v1=<hex>[,v1=<hex>]`) signs the raw body under the
 * webhook secret, within the tolerance. During a secret rotation the gateway sends one `v1` per
 * secret, so any match is enough.
 */
export async function verifyProjectConnectorWebhookSignature({
  secret,
  header,
  rawBody,
  nowEpochMs,
}: {
  secret: string;
  header: string | null;
  rawBody: string;
  nowEpochMs: number;
}): Promise<boolean> {
  if (header === null) {
    return false;
  }
  let timestamp: string | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const separator = part.indexOf("=");
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === "t") {
      timestamp = value;
    } else if (key === "v1") {
      signatures.push(value.toLowerCase());
    }
  }
  if (timestamp === null || !/^\d+$/.test(timestamp) || signatures.length === 0) {
    return false;
  }
  if (Math.abs(nowEpochMs / 1000 - Number(timestamp)) > SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }
  const expected = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  return signatures.some((signature) => constantTimeEqual(signature, expected));
}

/** The header OOMOL would send for this body, for tests and the fake gateway. */
export async function signProjectConnectorWebhook({
  secret,
  rawBody,
  timestampSeconds,
}: {
  secret: string;
  rawBody: string;
  timestampSeconds: number;
}): Promise<string> {
  return `t=${timestampSeconds},v1=${await hmacSha256Hex(secret, `${timestampSeconds}.${rawBody}`)}`;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}
