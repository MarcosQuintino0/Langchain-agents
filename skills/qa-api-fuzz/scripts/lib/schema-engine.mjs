import fs from "node:fs/promises";
import path from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import fc from "fast-check";
import { clone, exists } from "./common.mjs";

export function effectiveSchema(schema = {}) {
  if (schema.allOf?.length) {
    const merged = {
      ...schema,
      allOf: undefined,
      type: schema.type || "object",
      properties: { ...(schema.properties || {}) },
      required: [...(schema.required || [])],
    };
    for (const part of schema.allOf) {
      const normalized = effectiveSchema(part);
      Object.assign(merged.properties, normalized.properties || {});
      merged.required.push(...(normalized.required || []));
      if (normalized.additionalProperties === false) merged.additionalProperties = false;
    }
    merged.required = [...new Set(merged.required)];
    return merged;
  }
  if (schema.oneOf?.length) return effectiveSchema(schema.oneOf[0]);
  if (schema.anyOf?.length) return effectiveSchema(schema.anyOf[0]);
  return schema;
}

export function schemaType(input = {}) {
  const schema = effectiveSchema(input);
  if (Array.isArray(schema.type))
    return schema.type.find((item) => item !== "null") || schema.type[0];
  return schema.type || (schema.properties ? "object" : "string");
}

function clampString(value, schema) {
  const min = Math.max(0, Number(schema.minLength || 0));
  const max = Number.isFinite(Number(schema.maxLength))
    ? Number(schema.maxLength)
    : Math.max(min, 64);
  let output = String(value);
  if (output.length < min) output += "A".repeat(min - output.length);
  if (output.length > max) output = output.slice(0, max);
  return output;
}

export function valueForSchema(input = {}, name = "value") {
  const schema = effectiveSchema(input);
  if (schema.const !== undefined) return clone(schema.const);
  if (schema.example !== undefined) return clone(schema.example);
  if (schema.examples?.length) return clone(schema.examples[0]);
  if (schema.default !== undefined) return clone(schema.default);
  if (schema.enum?.length) return clone(schema.enum[0]);

  switch (schemaType(schema)) {
    case "integer":
      return Number.isFinite(schema.minimum) ? Math.ceil(schema.minimum) : 1;
    case "number":
      return Number.isFinite(schema.minimum) ? schema.minimum : 1.25;
    case "boolean":
      return true;
    case "array": {
      const count = Math.max(1, Number(schema.minItems || 1));
      return Array.from({ length: count }, () =>
        valueForSchema(schema.items || { type: "string" }, name),
      );
    }
    case "object": {
      const required = new Set(schema.required || []);
      return Object.fromEntries(
        Object.entries(schema.properties || {})
          .filter(
            ([key, child]) =>
              !child?.readOnly &&
              (required.has(key) || Object.keys(schema.properties || {}).length <= 20),
          )
          .map(([key, child]) => [key, valueForSchema(child, key)]),
      );
    }
    case "string":
    default: {
      if (schema.format === "email" || /email/i.test(name))
        return clampString("qa-fuzz@example.com", schema);
      if (schema.format === "uuid") return "00000000-0000-4000-8000-000000000001";
      if (schema.format === "date") return "2026-01-15";
      if (schema.format === "date-time") return "2026-01-15T10:30:00.000Z";
      if (schema.format === "ipv4") return "192.0.2.1";
      if (schema.pattern) {
        try {
          const candidate = "qa-fuzz-value";
          if (new RegExp(schema.pattern).test(candidate)) return clampString(candidate, schema);
        } catch {
          // O lint reporta pattern invalido; o baseline usa fallback controlado.
        }
      }
      return clampString(`qa-fuzz-${name}`, schema);
    }
  }
}

export function wrongTypeValue(schema = {}) {
  switch (schemaType(schema)) {
    case "string":
      return 12345;
    case "integer":
    case "number":
      return "nao-e-numero";
    case "boolean":
      return "nao-e-boolean";
    case "array":
      return { value: "nao-e-array" };
    case "object":
      return "nao-e-objeto";
    default:
      return null;
  }
}

export function invalidValuesForSchema(input = {}) {
  const schema = effectiveSchema(input);
  const values = [];
  if (schema.enum?.length) values.push({ kind: "enum-invalid", value: "__qa_fuzz_invalid_enum__" });
  if (schema.const !== undefined)
    values.push({ kind: "const-invalid", value: "__qa_fuzz_invalid_const__" });
  switch (schemaType(schema)) {
    case "string":
      values.push({ kind: "empty", value: "" }, { kind: "blank", value: " " });
      if (schema.minLength > 0)
        values.push({
          kind: "below-min-length",
          value: "A".repeat(Math.max(0, schema.minLength - 1)),
        });
      if (Number.isFinite(schema.maxLength))
        values.push({ kind: "above-max-length", value: "A".repeat(schema.maxLength + 1) });
      values.push(
        { kind: "huge-string", value: "A".repeat(10000) },
        { kind: "unicode", value: "emoji-😀-漢字-ç".repeat(20) },
        { kind: "control-char", value: "controle-\u0000-null" },
        { kind: "sql-like", value: "Robert'); DROP TABLE users;--" },
        { kind: "path-traversal", value: "../".repeat(80) },
      );
      if (schema.format) values.push({ kind: "invalid-format", value: "formato-invalido" });
      if (schema.pattern)
        values.push({ kind: "invalid-pattern", value: "__nao_corresponde_ao_pattern__" });
      break;
    case "integer":
    case "number":
      if (Number.isFinite(schema.minimum))
        values.push({ kind: "below-minimum", value: schema.minimum - 1 });
      if (Number.isFinite(schema.maximum))
        values.push({ kind: "above-maximum", value: schema.maximum + 1 });
      values.push(
        { kind: "negative", value: -1 },
        { kind: "max-safe", value: Number.MAX_SAFE_INTEGER },
        { kind: "huge-number", value: 1e308 },
        { kind: "numeric-string", value: "NaN" },
      );
      if (schemaType(schema) === "integer") values.push({ kind: "fractional", value: 1.5 });
      break;
    case "boolean":
      values.push({ kind: "boolean-string", value: "true" }, { kind: "boolean-number", value: 1 });
      break;
    case "array":
      if (schema.minItems > 0) values.push({ kind: "below-min-items", value: [] });
      if (Number.isFinite(schema.maxItems)) {
        values.push({
          kind: "above-max-items",
          value: Array.from({ length: schema.maxItems + 1 }, () =>
            valueForSchema(schema.items || {}),
          ),
        });
      }
      values.push({ kind: "null-item", value: [null] });
      break;
    case "object":
      values.push({ kind: "object-null", value: null }, { kind: "object-array", value: [] });
      break;
    default:
      break;
  }
  values.push({ kind: "wrong-type", value: wrongTypeValue(schema) }, { kind: "null", value: null });
  return values;
}

function arbitraryForSchema(input = {}, depth = 0) {
  const schema = effectiveSchema(input);
  if (schema.const !== undefined) return fc.constant(clone(schema.const));
  if (schema.enum?.length) return fc.constantFrom(...schema.enum.map(clone));
  if (depth > 4) return fc.constant(valueForSchema(schema));
  switch (schemaType(schema)) {
    case "integer":
      return fc.integer({
        min: Number.isFinite(schema.minimum) ? Math.ceil(schema.minimum) : -1000,
        max: Number.isFinite(schema.maximum) ? Math.floor(schema.maximum) : 1000,
      });
    case "number":
      return fc.double({
        min: Number.isFinite(schema.minimum) ? schema.minimum : -1000,
        max: Number.isFinite(schema.maximum) ? schema.maximum : 1000,
        noNaN: true,
        noDefaultInfinity: true,
      });
    case "boolean":
      return fc.boolean();
    case "array":
      return fc.array(arbitraryForSchema(schema.items || {}, depth + 1), {
        minLength: Number(schema.minItems || 0),
        maxLength: Math.min(Number(schema.maxItems || 5), 20),
      });
    case "object": {
      const required = new Set(schema.required || []);
      const model = Object.fromEntries(
        Object.entries(schema.properties || {})
          .filter(([, child]) => !child?.readOnly)
          .map(([key, child]) => [
            key,
            required.has(key)
              ? arbitraryForSchema(child, depth + 1)
              : fc.option(arbitraryForSchema(child, depth + 1), { nil: undefined }),
          ]),
      );
      return fc
        .record(model)
        .map((value) =>
          Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)),
        );
    }
    case "string":
    default: {
      if (schema.format === "email")
        return fc.emailAddress().map((value) => clampString(value, schema));
      if (schema.format === "uuid") return fc.uuid();
      return fc.string({
        minLength: Number(schema.minLength || 0),
        maxLength: Math.min(Number(schema.maxLength || 64), 256),
      });
    }
  }
}

export function sampleSchema(schema, { seed = 1, count = 1 } = {}) {
  return fc.sample(arbitraryForSchema(schema), { seed, numRuns: count });
}

export function createAjv() {
  const ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true });
  addFormats(ajv);
  return ajv;
}

export function validateAgainstSchema(schema, value) {
  if (!schema) return { valid: true, errors: [] };
  try {
    const validate = createAjv().compile(schema);
    const valid = validate(value);
    return { valid: Boolean(valid), errors: validate.errors || [] };
  } catch (error) {
    return {
      valid: false,
      errors: [{ instancePath: "$", message: `schema invalido: ${error.message}` }],
    };
  }
}

export async function resolveSchemaReference(projectRoot, responseContract = {}) {
  if (responseContract.schema) return responseContract.schema;
  if (!responseContract.schemaRef) return null;
  const resolved = path.resolve(projectRoot, responseContract.schemaRef);
  const relative = path.relative(projectRoot, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative) || !(await exists(resolved)))
    return null;
  return JSON.parse(await fs.readFile(resolved, "utf8"));
}
