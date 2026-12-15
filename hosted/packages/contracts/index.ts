import validators from "./.cache/validate.mjs";
import type { Contracts } from "./types.generated.ts";

export type * from "./types.generated.ts";
export const release = "task-board/react-dab/1.0.0" as const;
export type Files = Readonly<Record<string, string>>;

export function is<K extends keyof Contracts>(kind: K, input: unknown): input is Contracts[K] {
  return validators[kind](input) === true;
}

export function parse<K extends keyof Contracts>(kind: K, input: unknown): Contracts[K] {
  if (!is(kind, input)) throw new Error("Invalid " + kind);
  return input;
}

// RFC 8785 on JSON data. Reject invalid Unicode, unsupported types and values
// JSON.stringify would otherwise silently discard or replace.
export function canonical(value: unknown): string {
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) {
    return JSON.stringify(value);
  }
  if (typeof value === "string" && value.isWellFormed()) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + Array.from(value, canonical).join(",") + "]";
  if (typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    const obj = value as Record<string, unknown>;
    return (
      "{" +
      Object.keys(obj)
        .sort()
        .map((k) => canonical(k) + ":" + canonical(obj[k]))
        .join(",") +
      "}"
    );
  }
  throw new Error("Expected valid JSON");
}

export async function sha256(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  return "sha256:" + toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const digest = (value: unknown) => sha256(canonical(value));
