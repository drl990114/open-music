import { jsonSchema } from "ai";
import { z } from "zod";

/** Keep the domain schema exact while adapting its wire format to strict output. */
export function structuredOutputSchema<T>(schema: z.ZodType<T>) {
  const optionalFields = new WeakMap<object, Set<string>>();
  const wire = z.toJSONSchema(schema, {
    target: "draft-7",
    io: "output",
    override: ({ zodSchema, jsonSchema: node }) => {
      // Zod emits oneOf for discriminated/exclusive unions. Strict output
      // accepts anyOf; the original union validator still enforces exclusivity.
      if (zodSchema._zod.def.type === "union" && node.oneOf) {
        node.anyOf = node.oneOf;
        delete node.oneOf;
      }
      // Like Zod's OpenAPI converter, represent tuple positions as an item
      // union. Strict providers accept one items schema, not an items array.
      // The original tuple validator below still enforces position and length.
      if (zodSchema._zod.def.type === "tuple" && Array.isArray(node.items)) {
        const items = [...new Map(node.items.map(item => {
          if (typeof item === "boolean") throw new Error("不支持布尔形式的元组元素 schema");
          return [JSON.stringify(item), item] as const;
        })).values()];
        node.items = items.length > 1 ? { anyOf: items } : items[0] ?? {};
        delete node.additionalItems;
      }
      if (node.type === "object" && node.properties) {
        const required = new Set(node.required ?? []);
        const optional = new Set(Object.keys(node.properties).filter(key => !required.has(key)));
        optionalFields.set(zodSchema, optional);
        for (const key of optional) {
          const property = node.properties[key];
          if (typeof property === "boolean") throw new Error("不支持布尔形式的可选字段 schema");
          node.properties[key] = { anyOf: [property, { type: "null" }] };
        }
        node.required = Object.keys(node.properties);
        node.additionalProperties = false;
      }
    },
  });

  const decode = (source: z.ZodType, value: unknown): unknown => {
    if (source instanceof z.ZodOptional || source instanceof z.ZodNullable || source instanceof z.ZodDefault) {
      return value === null ? value : decode(source.unwrap() as z.ZodType, value);
    }
    if (source instanceof z.ZodObject && value !== null && typeof value === "object" && !Array.isArray(value)) {
      const shape = source.shape as Record<string, z.ZodType>;
      const optional = optionalFields.get(source);
      return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
        const field = shape[key];
        // Null is a wire sentinel only for an optional, non-nullable field.
        // Preserve real nullable values, false, zero, and all unknown fields
        // so the original strict validator can still reject extra data.
        if (field && item === null && optional?.has(key) && !field.safeParse(null).success) return [];
        return [[key, field ? decode(field, item) : item]];
      }));
    }
    if (source instanceof z.ZodArray && Array.isArray(value)) {
      return value.map(item => decode(source.element as z.ZodType, item));
    }
    if (source instanceof z.ZodTuple && Array.isArray(value)) {
      return value.map((item, index) => {
        const field = source.def.items[index] ?? source.def.rest;
        return field ? decode(field as z.ZodType, item) : item;
      });
    }
    if (source instanceof z.ZodUnion) {
      for (const option of source.options as readonly z.ZodType[]) {
        const decoded = decode(option, value);
        if (option.safeParse(decoded).success) return decoded;
      }
    }
    return value;
  };

  // Zod's type also describes older drafts; this conversion explicitly targets
  // draft 7, the same target used by the SDK's built-in zodSchema adapter.
  return jsonSchema<T>(wire as Parameters<typeof jsonSchema<T>>[0], {
    validate: async value => {
      const result = await schema.safeParseAsync(decode(schema, value));
      return result.success
        ? { success: true, value: result.data }
        : { success: false, error: result.error };
    },
  });
}
