// AES-256-GCM encryption of stored API keys (section 12).
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ApiError } from "./errors";

export const ENCRYPTION_KEY_MISSING_MESSAGE =
  "APP_ENCRYPTION_KEY is not set, so API keys cannot be stored. Set it to 32 random bytes in base64 " +
  "(e.g. `openssl rand -base64 32`), or use apiKeyEnv to read the key from an environment variable.";

function loadKey(): Buffer | null {
  const raw = process.env.APP_ENCRYPTION_KEY;
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new ApiError(500, "bad_encryption_key", `APP_ENCRYPTION_KEY must decode to 32 bytes; it decodes to ${key.length}.`);
  }
  return key;
}

export function encryptionAvailable(): boolean {
  try {
    return loadKey() !== null;
  } catch {
    return false;
  }
}

export function encryptSecret(plain: string): string {
  const key = loadKey();
  if (!key) throw new ApiError(400, "encryption_unavailable", ENCRYPTION_KEY_MISSING_MESSAGE);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

export function decryptSecret(stored: string): string {
  const key = loadKey();
  if (!key) throw new ApiError(500, "encryption_unavailable", "A stored API key exists but APP_ENCRYPTION_KEY is not set.");
  const [v, iv, tag, ct] = stored.split(":");
  if (v !== "v1" || !iv || !tag || !ct) throw new ApiError(500, "bad_ciphertext", "Stored API key is malformed.");
  try {
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
  } catch {
    throw new ApiError(500, "decrypt_failed", "Stored API key could not be decrypted (was APP_ENCRYPTION_KEY changed?).");
  }
}
