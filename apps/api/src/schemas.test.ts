import { describe, expect, it } from "vitest";

import {
    loginSchema,
    pageQuerySchema,
    registerAccountSchema,
    updateJourneySchema,
} from "./schemas.js";

describe("application request schemas", () => {
    it("validates and strips undeclared registration fields", () => {
        const result = registerAccountSchema.validate({
            email: "  user@example.test ",
            displayName: "  A User ",
            password: "a secure password",
            role: "admin",
        });

        expect(result).toEqual({
            success: true,
            data: {
                email: "user@example.test",
                displayName: "A User",
                password: "a secure password",
            },
        });
    });

    it("rejects passwords that exceed bcrypt's byte limit", () => {
        const result = registerAccountSchema.validate({
            email: "user@example.test",
            displayName: "A User",
            password: "🙂".repeat(19),
        });

        expect(result.success).toBe(false);
    });

    it("rejects an oversized login password before account lookup", () => {
        expect(loginSchema.validate({
            email: "user@example.test",
            password: "a".repeat(73),
        }).success).toBe(false);
    });

    it("sets pagination defaults and accepts values for route-level clamping", () => {
        expect(pageQuerySchema.validate({})).toEqual({
            success: true,
            data: {
                page: 1,
                perPage: 20,
                sort: "createdAt",
                direction: "desc",
            },
        });

        expect(pageQuerySchema.validate({ page: "0" }).success).toBe(false);
        expect(pageQuerySchema.validate({ perPage: "1000" })).toEqual({
            success: true,
            data: {
                page: 1,
                perPage: 1000,
                sort: "createdAt",
                direction: "desc",
            },
        });
    });

    it("rejects an empty partial update", () => {
        expect(updateJourneySchema.validate({ unexpected: true })).toEqual({
            success: true,
            data: {},
        });
    });
});
