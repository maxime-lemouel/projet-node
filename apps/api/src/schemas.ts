import { Buffer } from "node:buffer";

import { v } from "@carnet/framework";

const passwordSchema = v.string()
    .min(10)
    .refine(
        (password) => Buffer.byteLength(password, "utf8") <= 72,
        "must not exceed 72 UTF-8 bytes",
        "max_bytes",
    );

const dateSchema = v.string()
    .pattern(/^\d{4}-\d{2}-\d{2}$/, "must use YYYY-MM-DD format")
    .refine((value) => {
        const date = new Date(`${value}T00:00:00.000Z`);

        return !Number.isNaN(date.getTime())
            && date.toISOString().slice(0, 10) === value;
    }, "must be a real calendar date", "date");

export const registerAccountSchema = v.object({
    email: v.string().trim().email().max(254),
    displayName: v.string().trim().min(1).max(100),
    password: passwordSchema,
});

export const loginSchema = v.object({
    email: v.string().trim().email().max(254),
    password: v.string().nonEmpty(),
});

export const updateProfileSchema = v.object({
    displayName: v.string().trim().min(1).max(100).optional(),
});

export const createJourneySchema = v.object({
    title: v.string().trim().min(1).max(160),
    description: v.string().trim().max(5000).nullable().optional(),
    visibility: v.list(["private", "public"] as const).default("private"),
});

export const updateJourneySchema = v.object({
    title: v.string().trim().min(1).max(160).optional(),
    description: v.string().trim().max(5000).nullable().optional(),
    visibility: v.list(["private", "public"] as const).optional(),
});

export const createStageSchema = v.object({
    title: v.string().trim().min(1).max(160),
    description: v.string().trim().max(5000).nullable().optional(),
    location: v.string().trim().max(200).nullable().optional(),
    visitedOn: dateSchema.nullable().optional(),
    position: v.number().int().min(0).optional(),
});

export const updateStageSchema = v.object({
    title: v.string().trim().min(1).max(160).optional(),
    description: v.string().trim().max(5000).nullable().optional(),
    location: v.string().trim().max(200).nullable().optional(),
    visitedOn: dateSchema.nullable().optional(),
    position: v.number().int().min(0).optional(),
});

export const createCommentSchema = v.object({
    body: v.string().trim().min(1).max(5000),
});

export const updateCommentSchema = v.object({
    body: v.string().trim().min(1).max(5000),
});

export const pageQuerySchema = v.object({
    page: v.number().coerce().int().min(1).default(1),
    perPage: v.number().coerce().int().min(1).max(100).default(20),
    search: v.string().trim().min(1).max(100).optional(),
    visibility: v.list(["private", "public"] as const).optional(),
    sort: v.list(["createdAt", "updatedAt", "title"] as const)
        .default("createdAt"),
});

export const paginationQuerySchema = v.object({
    page: v.number().coerce().int().min(1).default(1),
    perPage: v.number().coerce().int().min(1).max(100).default(20),
});
