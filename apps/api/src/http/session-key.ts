import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

function hexToKey(hexKey: string): Buffer {
  const key = Buffer.from(hexKey, "hex");
  if (key.length !== 32) {
    throw new Error("SESSION_KEY_SECRET must decode to exactly 32 bytes.");
  }
  return key;
}

export function encryptSessionKey(phoneNumber: string, primaryKeyHex: string): string {
  const key = hexToKey(primaryKeyHex);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(phoneNumber, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString("base64url");
}

function tryDecryptWithKey(payload: Buffer, keyHex: string): string {
  const key = hexToKey(keyHex);
  const iv = payload.subarray(0, IV_LENGTH);
  const tag = payload.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const ciphertext = payload.subarray(IV_LENGTH + TAG_LENGTH);

  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString("utf8");
}

export function decryptSessionKey(
  encoded: string,
  primaryKeyHex: string,
  previousKeyHex?: string,
): string {
  if (!encoded || !BASE64URL_REGEX.test(encoded)) {
    throw new Error("Malformed sessionKey encoding.");
  }
  const payload = Buffer.from(encoded, "base64url");
  if (payload.length <= IV_LENGTH + TAG_LENGTH) {
    throw new Error("Malformed sessionKey length.");
  }

  try {
    return tryDecryptWithKey(payload, primaryKeyHex);
  } catch {
    if (previousKeyHex) {
      return tryDecryptWithKey(payload, previousKeyHex);
    }
    throw new Error("Unable to decrypt sessionKey.");
  }
}
