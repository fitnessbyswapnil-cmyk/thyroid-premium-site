/**
 * lib/desk-mcp/validate.ts — PURE. Checks a tool's arguments against its
 * schema (lib/desk-mcp/types.ts Schema) before anything else runs.
 *
 * Only the keywords in that type are known. The answer is one plain sentence
 * naming the first field that is wrong, or null when all is well. The value
 * itself is never repeated: it can be her number or her message.
 */
import type { Schema } from "./types.ts";

const KIND: Record<Schema["type"], string> = {
  object: "a set of fields", string: "text", number: "a number", integer: "a whole number", boolean: "yes or no (true or false)", array: "a list",
};

function isKind(type: Schema["type"], v: unknown): boolean {
  switch (type) {
    case "object": return typeof v === "object" && v !== null && !Array.isArray(v);
    case "array": return Array.isArray(v);
    case "integer": return Number.isInteger(v);
    case "number": return typeof v === "number" && Number.isFinite(v);
    default: return typeof v === type;
  }
}

/** What is wrong with `value`, or null. `name` is how the sentence calls it. */
export function problemWith(schema: Schema, value: unknown, name = "The arguments"): string | null {
  if (!isKind(schema.type, value)) return `${name} must be ${KIND[schema.type]}.`;
  if (schema.enum && !schema.enum.includes(value as string | number)) return `${name} must be one of: ${schema.enum.join(", ")}.`;

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) return value ? `${name} is too short.` : `${name} is empty.`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${name} is too long (${schema.maxLength} characters at most).`;
    if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) return `${name} is not in the right form.`;
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return `${name} must be ${schema.minimum} or more.`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${name} must be ${schema.maximum} or less.`;
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${name} has too many entries (${schema.maxItems} at most).`;
    if (schema.items) {
      for (const [i, item] of value.entries()) {
        const p = problemWith(schema.items, item, `${name} ${i + 1}`);
        if (p) return p;
      }
    }
  }
  if (schema.type === "object") {
    const given = value as Record<string, unknown>;
    const known = schema.properties ?? {};
    for (const key of schema.required ?? []) if (!Object.hasOwn(given, key)) return `"${key}" is missing.`;
    for (const [key, v] of Object.entries(given)) {
      if (Object.hasOwn(known, key)) {
        const p = problemWith(known[key], v, `"${key}"`);
        if (p) return p;
      } else if (schema.additionalProperties === false) {
        return `"${key.slice(0, 40)}" is not something this takes.`;
      }
    }
  }
  return null;
}
