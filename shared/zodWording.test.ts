import { describe, it, expect } from "vitest";
import { z } from "zod";
import "./schema"; // sets the refusal wording once, as the server and the app load it

/**
 * WO #11422 (zod 3 -> 4). Several routes hand a refusal's first message
 * straight to the person. zod 4 changed the default words; these pin the
 * words kept for a missing field and a value of the wrong kind, and that a
 * schema's own message still wins.
 */
describe("refusal wording after the zod 4 upgrade", () => {
  const first = (schema: z.ZodType, input: unknown) => {
    const r = schema.safeParse(input);
    return r.success ? null : r.error.issues[0].message;
  };
  it("a missing field still reads 'Required'", () => {
    expect(first(z.object({ email: z.string() }), {})).toBe("Required");
    expect(first(z.object({ on: z.boolean() }), {})).toBe("Required");
  });
  it("a value of the wrong kind reads as it did under zod 3", () => {
    expect(first(z.object({ email: z.string() }), { email: 5 })).toBe("Expected string, received number");
    expect(first(z.object({ on: z.boolean() }), { on: "yes" })).toBe("Expected boolean, received string");
    expect(first(z.object({ n: z.number() }), { n: null })).toBe("Expected number, received null");
  });
  it("a schema's own message wins over the default", () => {
    expect(first(z.object({ name: z.string().min(1, "First name is required") }), { name: "" })).toBe("First name is required");
    expect(first(z.string({ error: (i) => (i.input === undefined ? "Phone number is required" : undefined) }), undefined)).toBe("Phone number is required");
  });
  it("the refusals are read from .issues (zod 4 has no .errors)", () => {
    const r = z.string().safeParse(1);
    expect(r.success).toBe(false);
    if (!r.success) { expect(Array.isArray(r.error.issues)).toBe(true); expect((r.error as any).errors).toBeUndefined(); }
  });
});
