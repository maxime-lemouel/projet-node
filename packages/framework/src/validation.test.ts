import { Readable } from "node:stream";

import { describe, expect, it } from "vitest";

import type { ControllerResponse, RequestContext } from "./types.js";
import {
    v,
    validateQuery,
    validationErrorResponse,
    withValidatedBody,
    type Infer,
    type ValidationResult,
} from "./validation.js";

function issuesOf(
    result: ValidationResult<unknown>,
): readonly { field: string; code: string }[] {
    if (result.success) {
        throw new Error("expected a validation failure");
    }

    return result.issues.map(({ field, code }) => ({ field, code }));
}

describe("string", () => {
    it("accepts a string and rejects other types", () => {
        expect(v.string().validate("ok")).toEqual({ success: true, data: "ok" });
        expect(issuesOf(v.string().validate(12))).toEqual([
            { field: "", code: "type" },
        ]);
        expect(issuesOf(v.string().validate(null))).toEqual([
            { field: "", code: "type" },
        ]);
        expect(issuesOf(v.string().validate(undefined))).toEqual([
            { field: "", code: "required" },
        ]);
    });

    it("applies min, max, nonEmpty, pattern, email and uuid", () => {
        expect(issuesOf(v.string().min(3).validate("ab"))).toEqual([
            { field: "", code: "min_length" },
        ]);
        expect(issuesOf(v.string().max(2).validate("abc"))).toEqual([
            { field: "", code: "max_length" },
        ]);
        expect(issuesOf(v.string().nonEmpty().validate(""))).toEqual([
            { field: "", code: "min_length" },
        ]);
        expect(issuesOf(v.string().pattern(/^\d+$/).validate("a1"))).toEqual([
            { field: "", code: "pattern" },
        ]);
        expect(v.string().email().validate("a@b.fr").success).toBe(true);
        expect(issuesOf(v.string().email().validate("nope"))).toEqual([
            { field: "", code: "email" },
        ]);
        expect(v.string().uuid().validate(
            "123e4567-e89b-42d3-a456-426614174000",
        ).success).toBe(true);
        expect(v.string().uuid().validate("123").success).toBe(false);
    });

    it("does not keep state with a global regex", () => {
        const schema = v.string().pattern(/a/g);

        expect(schema.validate("a").success).toBe(true);
        expect(schema.validate("a").success).toBe(true);
    });

    it("trims before checking the rules", () => {
        expect(v.string().trim().min(2).validate("  ab  ")).toEqual({
            success: true,
            data: "ab",
        });
        expect(v.string().trim().nonEmpty().validate("   ").success).toBe(false);
    });

    it("reports every failing rule at once", () => {
        const result = v.string().min(5).pattern(/^\d+$/).validate("ab");

        expect(issuesOf(result).map((issue) => issue.code)).toEqual([
            "min_length",
            "pattern",
        ]);
    });
});

describe("number", () => {
    it("rejects NaN, Infinity and numeric strings", () => {
        expect(v.number().validate(1.5)).toEqual({ success: true, data: 1.5 });
        expect(v.number().validate(Number.NaN).success).toBe(false);
        expect(v.number().validate(Number.POSITIVE_INFINITY).success).toBe(false);
        expect(v.number().validate("5").success).toBe(false);
    });

    it("applies int, min, max and positive", () => {
        expect(issuesOf(v.number().int().validate(1.5))).toEqual([
            { field: "", code: "integer" },
        ]);
        expect(issuesOf(v.number().min(10).validate(9))).toEqual([
            { field: "", code: "min" },
        ]);
        expect(issuesOf(v.number().max(10).validate(11))).toEqual([
            { field: "", code: "max" },
        ]);
        expect(v.number().positive().validate(0).success).toBe(false);
        expect(v.number().positive().validate(0.1).success).toBe(true);
    });

    it("coerces numeric strings only when asked", () => {
        expect(v.number().coerce().validate("42")).toEqual({
            success: true,
            data: 42,
        });
        expect(v.number().coerce().validate("").success).toBe(false);
        expect(v.number().coerce().validate("abc").success).toBe(false);
    });
});

describe("boolean", () => {
    it("accepts only booleans by default", () => {
        expect(v.boolean().validate(false)).toEqual({
            success: true,
            data: false,
        });
        expect(v.boolean().validate("true").success).toBe(false);
        expect(v.boolean().validate(1).success).toBe(false);
    });

    it("coerces true/false/1/0 strings when asked", () => {
        const schema = v.boolean().coerce();

        expect(schema.validate("true")).toEqual({ success: true, data: true });
        expect(schema.validate("0")).toEqual({ success: true, data: false });
        expect(schema.validate("yes").success).toBe(false);
    });
});

describe("list", () => {
    it("accepts only declared values", () => {
        const schema = v.list(["admin", "user"]);

        expect(schema.validate("admin")).toEqual({
            success: true,
            data: "admin",
        });
        expect(issuesOf(schema.validate("root"))).toEqual([
            { field: "", code: "one_of" },
        ]);
        expect(v.list([1, 2]).validate(2).success).toBe(true);
        expect(v.list([1, 2]).validate("2").success).toBe(false);
    });
});

describe("array", () => {
    it("validates each item and reports its index", () => {
        const result = v.array(v.number().int()).validate([1, "x", 3, 2.5]);

        expect(issuesOf(result)).toEqual([
            { field: "[1]", code: "type" },
            { field: "[3]", code: "integer" },
        ]);
    });

    it("applies min, max and nonEmpty", () => {
        expect(issuesOf(v.array(v.string()).min(2).validate(["a"]))).toEqual([
            { field: "", code: "min_items" },
        ]);
        expect(issuesOf(v.array(v.string()).max(1).validate(["a", "b"]))).toEqual([
            { field: "", code: "max_items" },
        ]);
        expect(v.array(v.string()).nonEmpty().validate([]).success).toBe(false);
    });

    it("rejects an oversized array without parsing its items", () => {
        const result = v.array(v.string()).max(1).validate([1, 2, 3]);

        expect(issuesOf(result)).toEqual([{ field: "", code: "max_items" }]);
    });

    it("rejects non-arrays", () => {
        expect(issuesOf(v.array(v.string()).validate({ 0: "a" }))).toEqual([
            { field: "", code: "type" },
        ]);
    });
});

describe("object", () => {
    const schema = v.object({
        name: v.string().min(1),
        age: v.number().int().optional(),
        address: v.object({
            zip: v.string().pattern(/^\d{5}$/),
            tags: v.array(v.string()).default(() => []),
        }),
    });

    it("returns cleaned data and removes undeclared keys at every level", () => {
        const result = schema.validate({
            name: "Ana",
            isAdmin: true,
            address: { zip: "67000", extra: 1 },
        });

        expect(result).toEqual({
            success: true,
            data: { name: "Ana", address: { zip: "67000", tags: [] } },
        });
    });

    it("reports nested errors with a dotted path", () => {
        const result = schema.validate({
            name: "",
            address: { zip: "abc", tags: ["ok", 3] },
        });

        expect(issuesOf(result)).toEqual([
            { field: "name", code: "min_length" },
            { field: "address.zip", code: "pattern" },
            { field: "address.tags[1]", code: "type" },
        ]);
    });

    it("reports missing required fields", () => {
        expect(issuesOf(schema.validate({}))).toEqual([
            { field: "name", code: "required" },
            { field: "address", code: "required" },
        ]);
    });

    it("rejects non-objects, including arrays and null", () => {
        for (const input of [null, [], "x", 3]) {
            expect(issuesOf(schema.validate(input))).toEqual([
                { field: "", code: "type" },
            ]);
        }
    });

    it("supports strict mode", () => {
        const strict = v.object({ a: v.string() }).strict();

        expect(issuesOf(strict.validate({ a: "x", b: 1 }))).toEqual([
            { field: "b", code: "unknown_key" },
        ]);
    });

    it("never reads inherited properties", () => {
        const input: unknown = Object.create({ name: "inherited" });

        expect(v.object({ name: v.string() }).validate(input).success).toBe(
            false,
        );
    });

    it("does not let __proto__ pollute the result", () => {
        const payload: unknown = JSON.parse(
            '{"a":"x","__proto__":{"polluted":true}}',
        );
        const result = v.object({ a: v.string() }).validate(payload);

        expect(result).toEqual({ success: true, data: { a: "x" } });
        expect(Object.hasOwn({}, "polluted")).toBe(false);
    });

    it("omits optional keys that are absent and keeps null for nullable", () => {
        const withNullable = v.object({
            a: v.string().optional(),
            b: v.string().nullable(),
        });

        expect(withNullable.validate({ b: null })).toEqual({
            success: true,
            data: { b: null },
        });
    });

    it("infers precise types", () => {
        type Output = Infer<typeof schema>;
        const sample: Output = {
            name: "x",
            address: { zip: "67000", tags: [] },
        };

        expect(sample.age).toBeUndefined();
    });
});

describe("default and refine", () => {
    it("uses a fresh default each time when given a function", () => {
        const schema = v.object({ tags: v.array(v.string()).default(() => []) });
        const first = schema.validate({});
        const second = schema.validate({});

        if (!first.success || !second.success) {
            throw new Error("unexpected failure");
        }

        expect(first.data.tags).not.toBe(second.data.tags);
    });

    it("runs custom rules after the type rules", () => {
        const schema = v.string().refine(
            (value) => value === value.toLowerCase(),
            "must be lowercase",
            "lowercase",
        );

        expect(schema.validate("abc").success).toBe(true);
        expect(issuesOf(schema.validate("Abc"))).toEqual([
            { field: "", code: "lowercase" },
        ]);
        expect(issuesOf(schema.validate(5))).toEqual([
            { field: "", code: "type" },
        ]);
    });
});

describe("validateQuery", () => {
    it("coerces query values and handles repeated keys", () => {
        const schema = v.object({
            page: v.number().int().coerce().default(1),
            active: v.boolean().coerce().optional(),
            tag: v.array(v.string()).optional(),
        });
        const result = validateQuery(
            schema,
            new URLSearchParams("page=2&active=true&tag=a&tag=b"),
        );

        expect(result).toEqual({
            success: true,
            data: { page: 2, active: true, tag: ["a", "b"] },
        });
    });
});

describe("422 response", () => {
    it("uses the common error format with field details", async () => {
        const result = v.object({ a: v.string() }).validate({});

        if (result.success) {
            throw new Error("expected failure");
        }

        const response = validationErrorResponse(result.issues);
        if (!(response.body instanceof Uint8Array)) {
            throw new Error("Expected a JSON response body");
        }

        const body: unknown = JSON.parse(
            Buffer.from(response.body).toString("utf8"),
        );

        if (
            typeof body !== "object"
            || body === null
            || !("error" in body)
            || typeof body.error !== "object"
            || body.error === null
            || !("code" in body.error)
            || typeof body.error.code !== "string"
            || !("details" in body.error)
            || !Array.isArray(body.error.details)
        ) {
            throw new Error("Expected a standard validation error");
        }

        expect(response.status).toBe(422);
        expect(response.headers["content-type"]).toContain("application/json");
        expect(body.error.code).toBe("VALIDATION_ERROR");
        expect(body.error.details).toEqual([
            { field: "a", code: "required", message: "is required" },
        ]);
    });
});

describe("withValidatedBody", () => {
    const schema = v.object({ title: v.string().min(1) });

    function contextWithBody(chunks: string[]): RequestContext {
        return {
            method: "POST",
            url: new URL("http://localhost/x"),
            headers: {},
            params: {},
            query: new URLSearchParams(),
            ip: "127.0.0.1",
            routeName: undefined,
            version: undefined,
            body: Readable.from(chunks.map((chunk) => Buffer.from(chunk))),
        };
    }

    const handler = (
        _context: RequestContext,
        data: Infer<typeof schema>,
    ): Promise<ControllerResponse> => Promise.resolve({
        format: "json",
        status: 201,
        data,
    });

    it("calls the handler with cleaned data", async () => {
        const controller = withValidatedBody(schema, handler);
        const response = await controller(
            contextWithBody(['{"title":"a",', '"hack":1}']),
        );

        expect(response).toEqual({
            format: "json",
            status: 201,
            data: { title: "a" },
        });
    });

    it("answers 422 with details when validation fails", async () => {
        const response = await withValidatedBody(schema, handler)(
            contextWithBody(['{"title":""}']),
        );

        expect(response.status).toBe(422);
        expect(response.data).toMatchObject({
            error: {
                code: "VALIDATION_ERROR",
                details: [{ field: "title", code: "min_length" }],
            },
        });
    });

    it("answers 400 for invalid JSON and 413 for a body that is too large", async () => {
        const controller = withValidatedBody(schema, handler, { maxBytes: 10 });

        expect((await controller(contextWithBody(["{nope"]))).status).toBe(400);
        expect(
            (await controller(contextWithBody(['{"title":"too long"}']))).status,
        ).toBe(413);
    });

    it("answers 400 for an empty body", async () => {
        const response = await withValidatedBody(schema, handler)(
            contextWithBody([]),
        );

        expect(response.status).toBe(400);
    });
});
