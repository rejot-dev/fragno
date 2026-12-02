export type FileKey = string;

// As long as an S3 object key may be. A key is a path whose parents a write reads, so its length
// and depth bound that work.
const MAX_FILE_KEY_BYTES = 1_024;
const MAX_FILE_KEY_SEGMENTS = 64;

export type FileKeyValidationResult =
  | { valid: true }
  | {
      valid: false;
      reason:
        | "EMPTY"
        | "TOO_LONG"
        | "TOO_DEEP"
        | "EMPTY_SEGMENT"
        | "DOT_SEGMENT"
        | "CONTROL_CHARACTERS";
    };

const hasControlCharacters = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const utf8ByteLength = (value: string): number => {
  if (typeof Buffer !== "undefined") {
    return Buffer.byteLength(value, "utf8");
  }

  return new TextEncoder().encode(value).byteLength;
};

export const validateFileKey = (value: string): FileKeyValidationResult => {
  if (value.length === 0) {
    return { valid: false, reason: "EMPTY" };
  }

  if (hasControlCharacters(value)) {
    return { valid: false, reason: "CONTROL_CHARACTERS" };
  }

  if (utf8ByteLength(value) > MAX_FILE_KEY_BYTES) {
    return { valid: false, reason: "TOO_LONG" };
  }

  const segments = value.split("/");
  if (segments.length > MAX_FILE_KEY_SEGMENTS) {
    return { valid: false, reason: "TOO_DEEP" };
  }
  for (const segment of segments) {
    if (segment.length === 0) {
      return { valid: false, reason: "EMPTY_SEGMENT" };
    }

    if (segment === "." || segment === "..") {
      return { valid: false, reason: "DOT_SEGMENT" };
    }
  }

  return { valid: true };
};

export const assertFileKey = (value: string): FileKey => {
  const result = validateFileKey(value);
  if (!result.valid) {
    throw new Error("INVALID_FILE_KEY");
  }
  return value;
};

export const splitFileKey = (value: string): readonly string[] => assertFileKey(value).split("/");
