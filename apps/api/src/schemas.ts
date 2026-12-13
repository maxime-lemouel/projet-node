import { Buffer } from "node:buffer";

import { v } from "@carnet/framework";

const passwordSchema = v.string()
    .min(10)
    .refine(
        (password) => Buffer.byteLength(password, "utf8") <= 72,
        "must not exceed 72 UTF-8 bytes",
        "max_bytes",
    );
const loginPasswordSchema = v.string().nonEmpty().refine(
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

const visibilities: readonly ("private" | "public")[] = [
    "private",
    "public",
];
const journeySortFields: readonly (
    "createdAt" | "title" | "stageCount" | "commentCount"
)[] = ["createdAt", "title", "stageCount", "commentCount"];
const sortDirections: readonly ("asc" | "desc")[] = ["asc", "desc"];
const tagsSchema = v.array(v.string().trim().min(1).max(40))
    .refine((tags) => tags.length <= 20, "must contain at most 20 tags");

export const registerAccountSchema = v.object({
    email: v.string().trim().email().max(254),
    displayName: v.string().trim().min(1).max(100),
    password: passwordSchema,
});

export const loginSchema = v.object({
    email: v.string().trim().email().max(254),
    password: loginPasswordSchema,
});

export const updateProfileSchema = v.object({
    displayName: v.string().trim().min(1).max(100).optional(),
});

export const createJourneySchema = v.object({
    title: v.string().trim().min(1).max(160),
    summary: v.string().trim().max(5000).nullable().optional(),
    tags: tagsSchema.default(() => []),
    visibility: v.list(visibilities).default("private"),
});

export const updateJourneySchema = v.object({
    title: v.string().trim().min(1).max(160).optional(),
    summary: v.string().trim().max(5000).nullable().optional(),
    tags: tagsSchema.optional(),
    visibility: v.list(visibilities).optional(),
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
    perPage: v.number().coerce().int().min(1).default(20),
    search: v.string().trim().min(1).max(100).optional(),
    authorId: v.string().uuid().optional(),
    visibility: v.list(visibilities).optional(),
    sort: v.list(journeySortFields).default("createdAt"),
    direction: v.list(sortDirections).default("desc"),
});

export const paginationQuerySchema = v.object({
    page: v.number().coerce().int().min(1).default(1),
    perPage: v.number().coerce().int().min(1).default(20),
});

export const storedFileSchema = v.object({
    name: v.string().pattern(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,10}$/,
    ),
    type: v.string().nonEmpty(),
    size: v.number().int().min(1),
});
