import { randomUUID } from "node:crypto";

import type { Database, Page } from "@carnet/framework";

export interface Account {
    readonly id: string;
    readonly email: string;
    readonly displayName: string;
    readonly role: string;
    readonly createdAt: string;
    readonly avatarFileName: string | null;
}

export interface AccountCredentials extends Account {
    readonly passwordHash: string;
}

export interface Author {
    readonly id: string;
    readonly displayName: string;
    readonly avatarFileName: string | null;
}

export interface Journey {
    readonly id: string;
    readonly ownerId: string;
    readonly title: string;
    readonly summary: string | null;
    readonly tags: readonly string[];
    readonly coverFileName: string | null;
    readonly visibility: "private" | "public";
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly author: Author;
    readonly stageCount: number;
    readonly commentCount: number;
}

export interface Stage {
    readonly id: string;
    readonly journeyId: string;
    readonly title: string;
    readonly description: string | null;
    readonly location: string | null;
    readonly visitedOn: string | null;
    readonly photoFileName: string | null;
    readonly position: number;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly author: Author;
}

export interface Comment {
    readonly id: string;
    readonly journeyId: string;
    readonly authorId: string;
    readonly authorName: string;
    readonly body: string;
    readonly createdAt: string;
    readonly updatedAt: string;
}

export interface CommentAccess extends Comment {
    readonly journeyOwnerId: string;
}

export interface Pagination {
    readonly page: number;
    readonly perPage: number;
}

export interface JourneyFilters extends Pagination {
    readonly search?: string;
    readonly authorId?: string;
    readonly visibility?: "private" | "public";
    readonly sort: "createdAt" | "title" | "stageCount" | "commentCount";
    readonly direction: "asc" | "desc";
}

export interface Metrics {
    readonly accounts: number;
    readonly journeys: number;
    readonly stages: number;
    readonly comments: number;
}

export interface ApiStore {
    findAccountByEmail(email: string): Promise<AccountCredentials | undefined>;
    findAccountById(id: string): Promise<Account | undefined>;
    createAccount(input: {
        readonly email: string;
        readonly displayName: string;
        readonly passwordHash: string;
    }): Promise<AccountCredentials>;
    updateAccount(id: string, displayName: string): Promise<Account | undefined>;
    updateAccountAvatar(
        id: string,
        fileName: string,
    ): Promise<Account | undefined>;
    createJourney(input: {
        readonly ownerId: string;
        readonly title: string;
        readonly summary: string | null;
        readonly tags: readonly string[];
        readonly visibility: "private" | "public";
    }): Promise<Journey>;
    listJourneys(
        userId: string,
        filters: JourneyFilters,
    ): Promise<Page<Journey>>;
    findJourney(id: string): Promise<Journey | undefined>;
    updateJourney(
        id: string,
        input: {
            readonly title?: string;
            readonly summary?: string | null;
            readonly tags?: readonly string[];
            readonly visibility?: "private" | "public";
        },
    ): Promise<Journey | undefined>;
    updateJourneyCover(
        id: string,
        fileName: string,
    ): Promise<Journey | undefined>;
    deleteJourney(id: string): Promise<boolean>;
    listStages(
        journeyId: string,
        pagination: Pagination,
    ): Promise<Page<Stage>>;
    getJourneyStages(journeyId: string): Promise<readonly Stage[]>;
    createStage(input: {
        readonly journeyId: string;
        readonly title: string;
        readonly description: string | null;
        readonly location: string | null;
        readonly visitedOn: string | null;
        readonly position?: number;
    }): Promise<Stage>;
    findStage(journeyId: string, id: string): Promise<Stage | undefined>;
    updateStagePhoto(
        journeyId: string,
        id: string,
        fileName: string,
    ): Promise<Stage | undefined>;
    updateStage(
        journeyId: string,
        id: string,
        input: {
            readonly title?: string;
            readonly description?: string | null;
            readonly location?: string | null;
            readonly visitedOn?: string | null;
            readonly position?: number;
        },
    ): Promise<Stage | undefined>;
    deleteStage(journeyId: string, id: string): Promise<boolean>;
    listComments(
        journeyId: string,
        pagination: Pagination,
    ): Promise<Page<Comment>>;
    getJourneyComments(journeyId: string): Promise<readonly Comment[]>;
    createComment(input: {
        readonly journeyId: string;
        readonly authorId: string;
        readonly body: string;
    }): Promise<Comment>;
    findComment(id: string): Promise<CommentAccess | undefined>;
    updateComment(
        id: string,
        authorId: string,
        body: string,
    ): Promise<Comment | undefined>;
    deleteComment(id: string): Promise<boolean>;
    getMetrics(): Promise<Metrics>;
    toPublicAccount(account: AccountCredentials): Account;
}

function field(row: Readonly<Record<string, unknown>>, name: string): unknown {
    if (!Object.hasOwn(row, name)) {
        throw new Error(`Database row is missing "${name}"`);
    }

    return row[name];
}

function stringField(
    row: Readonly<Record<string, unknown>>,
    name: string,
): string {
    const value = field(row, name);

    if (typeof value !== "string") {
        throw new Error(`Database field "${name}" is not a string`);
    }

    return value;
}

function nullableStringField(
    row: Readonly<Record<string, unknown>>,
    name: string,
): string | null {
    const value = field(row, name);

    if (value === null) {
        return null;
    }

    if (typeof value !== "string") {
        throw new Error(`Database field "${name}" is not a nullable string`);
    }

    return value;
}

function dateField(
    row: Readonly<Record<string, unknown>>,
    name: string,
): string {
    const value = field(row, name);

    if (value instanceof Date) {
        return value.toISOString();
    }
    if (typeof value === "string") {
        return value;
    }

    throw new Error(`Database field "${name}" is not a date`);
}

function numberField(
    row: Readonly<Record<string, unknown>>,
    name: string,
): number {
    const value = field(row, name);
    const number = typeof value === "number" ? value : Number(value);

    if (!Number.isFinite(number)) {
        throw new Error(`Database field "${name}" is not a number`);
    }

    return number;
}

function stringArrayField(
    row: Readonly<Record<string, unknown>>,
    name: string,
): readonly string[] {
    const value = field(row, name);

    if (
        !Array.isArray(value)
        || !value.every((item: unknown) => typeof item === "string")
    ) {
        throw new Error(`Database field "${name}" is not a string array`);
    }

    return value;
}

function visibilityField(
    row: Readonly<Record<string, unknown>>,
): "private" | "public" {
    const value = stringField(row, "visibility");

    if (value !== "private" && value !== "public") {
        throw new Error("Database field \"visibility\" is invalid");
    }

    return value;
}

function authorFromRow(
    row: Readonly<Record<string, unknown>>,
    prefix: string,
): Author {
    return {
        id: stringField(row, `${prefix}id`),
        displayName: stringField(row, `${prefix}name`),
        avatarFileName: nullableStringField(row, `${prefix}avatar_file_name`),
    };
}

function accountFromRow(
    row: Readonly<Record<string, unknown>>,
): AccountCredentials {
    return {
        id: stringField(row, "id"),
        email: stringField(row, "email"),
        displayName: stringField(row, "display_name"),
        passwordHash: stringField(row, "password_hash"),
        role: stringField(row, "role"),
        createdAt: dateField(row, "created_at"),
        avatarFileName: nullableStringField(row, "avatar_file_name"),
    };
}

function publicAccountFromRow(
    row: Readonly<Record<string, unknown>>,
): Account {
    return {
        id: stringField(row, "id"),
        email: stringField(row, "email"),
        displayName: stringField(row, "display_name"),
        role: stringField(row, "role"),
        createdAt: dateField(row, "created_at"),
        avatarFileName: nullableStringField(row, "avatar_file_name"),
    };
}

function publicAccount(account: AccountCredentials): Account {
    return {
        id: account.id,
        email: account.email,
        displayName: account.displayName,
        role: account.role,
        createdAt: account.createdAt,
        avatarFileName: account.avatarFileName,
    };
}

function journeyFromRow(
    row: Readonly<Record<string, unknown>>,
): Journey {
    return {
        id: stringField(row, "id"),
        ownerId: stringField(row, "owner_id"),
        title: stringField(row, "title"),
        summary: nullableStringField(row, "summary"),
        tags: stringArrayField(row, "tags"),
        coverFileName: nullableStringField(row, "cover_file_name"),
        visibility: visibilityField(row),
        createdAt: dateField(row, "created_at"),
        updatedAt: dateField(row, "updated_at"),
        author: authorFromRow(row, "author_"),
        stageCount: numberField(row, "stage_count"),
        commentCount: numberField(row, "comment_count"),
    };
}

function stageFromRow(
    row: Readonly<Record<string, unknown>>,
): Stage {
    const visitedOn = field(row, "visited_on");

    return {
        id: stringField(row, "id"),
        journeyId: stringField(row, "journey_id"),
        title: stringField(row, "title"),
        description: nullableStringField(row, "description"),
        location: nullableStringField(row, "location"),
        visitedOn: visitedOn instanceof Date
            ? visitedOn.toISOString().slice(0, 10)
            : typeof visitedOn === "string"
            ? visitedOn
            : null,
        photoFileName: nullableStringField(row, "photo_file_name"),
        position: numberField(row, "position"),
        createdAt: dateField(row, "created_at"),
        updatedAt: dateField(row, "updated_at"),
        author: authorFromRow(row, "author_"),
    };
}

function commentFromRow(
    row: Readonly<Record<string, unknown>>,
): Comment {
    return {
        id: stringField(row, "id"),
        journeyId: stringField(row, "journey_id"),
        authorId: stringField(row, "author_id"),
        authorName: stringField(row, "author_name"),
        body: stringField(row, "body"),
        createdAt: dateField(row, "created_at"),
        updatedAt: dateField(row, "updated_at"),
    };
}

const JOURNEY_SELECT = `
    SELECT
        j.id,
        j.owner_id,
        j.title,
        j.summary,
        j.tags,
        j.cover_file_name,
        j.visibility,
        j.created_at,
        j.updated_at,
        author.id AS author_id,
        author.display_name AS author_name,
        author.avatar_file_name AS author_avatar_file_name,
        (SELECT count(*) FROM stages AS s WHERE s.journey_id = j.id)
            AS stage_count,
        (
            SELECT count(*) FROM comments AS c
            WHERE c.journey_id = j.id AND c.deleted_at IS NULL
        ) AS comment_count
    FROM journeys AS j
    JOIN users AS author ON author.id = j.owner_id`;

const STAGE_SELECT = `
    SELECT
        s.id,
        s.journey_id,
        s.title,
        s.description,
        s.location,
        s.visited_on,
        s.photo_file_name,
        s.position,
        s.created_at,
        s.updated_at,
        author.id AS author_id,
        author.display_name AS author_name,
        author.avatar_file_name AS author_avatar_file_name
    FROM stages AS s
    JOIN journeys AS j ON j.id = s.journey_id
    JOIN users AS author ON author.id = j.owner_id`;

const COMMENT_SELECT = `
    SELECT
        c.id,
        c.journey_id,
        c.author_id,
        c.body,
        c.created_at,
        c.updated_at,
        author.display_name AS author_name
    FROM comments AS c
    JOIN users AS author ON author.id = c.author_id`;

const COMMENT_ACCESS_SELECT = `
    SELECT
        c.id,
        c.journey_id,
        c.author_id,
        c.body,
        c.created_at,
        c.updated_at,
        author.display_name AS author_name,
        j.owner_id AS owner_id
    FROM comments AS c
    JOIN users AS author ON author.id = c.author_id
    JOIN journeys AS j ON j.id = c.journey_id`;

function paginationMeta(page: number, perPage: number, total: number) {
    return {
        page,
        perPage,
        total,
        totalPages: Math.ceil(total / perPage),
    };
}

export class ApplicationStore implements ApiStore {
    constructor(private readonly database: Database) {}

    async findAccountByEmail(
        email: string,
    ): Promise<AccountCredentials | undefined> {
        const row = await this.database.table("users")
            .select(
                "id",
                "email",
                "display_name",
                "password_hash",
                "role",
                "created_at",
                "avatar_file_name",
            )
            .where("email", email)
            .first();

        return row === undefined ? undefined : accountFromRow(row);
    }

    async findAccountById(id: string): Promise<Account | undefined> {
        const row = await this.database.table("users")
            .select(
                "id",
                "email",
                "display_name",
                "role",
                "created_at",
                "avatar_file_name",
            )
            .where("id", id)
            .first();

        return row === undefined ? undefined : publicAccountFromRow(row);
    }

    async createAccount(input: {
        readonly email: string;
        readonly displayName: string;
        readonly passwordHash: string;
    }): Promise<AccountCredentials> {
        const result = await this.database.table("users")
            .returning(
                "id",
                "email",
                "display_name",
                "password_hash",
                "role",
                "created_at",
                "avatar_file_name",
            )
            .insert({
                id: randomUUID(),
                email: input.email,
                display_name: input.displayName,
                password_hash: input.passwordHash,
                role: "user",
            });
        const row = result.rows[0];

        if (row === undefined) {
            throw new Error("Account insert returned no row");
        }

        return accountFromRow(row);
    }

    async updateAccount(
        id: string,
        displayName: string,
    ): Promise<Account | undefined> {
        const result = await this.database.table("users")
            .where("id", id)
            .returning(
                "id",
                "email",
                "display_name",
                "role",
                "created_at",
                "avatar_file_name",
            )
            .update({ display_name: displayName });
        const row = result.rows[0];

        return row === undefined
            ? undefined
            : publicAccountFromRow(row);
    }

    async updateAccountAvatar(
        id: string,
        fileName: string,
    ): Promise<Account | undefined> {
        const result = await this.database.table("users")
            .where("id", id)
            .returning(
                "id",
                "email",
                "display_name",
                "role",
                "created_at",
                "avatar_file_name",
            )
            .update({ avatar_file_name: fileName });
        const row = result.rows[0];

        return row === undefined
            ? undefined
            : publicAccountFromRow(row);
    }

    async createJourney(input: {
        readonly ownerId: string;
        readonly title: string;
        readonly summary: string | null;
        readonly tags: readonly string[];
        readonly visibility: "private" | "public";
    }): Promise<Journey> {
        const result = await this.database.table("journeys")
            .returning("id")
            .insert({
                id: randomUUID(),
                owner_id: input.ownerId,
                title: input.title,
                summary: input.summary,
                tags: [...input.tags],
                visibility: input.visibility,
            });
        const row = result.rows[0];

        if (row === undefined) {
            throw new Error("Journey insert returned no row");
        }

        const journey = await this.findJourney(stringField(row, "id"));

        if (journey === undefined) {
            throw new Error("Inserted journey could not be reloaded");
        }

        return journey;
    }

    async listJourneys(
        userId: string,
        filters: JourneyFilters,
    ): Promise<Page<Journey>> {
        const values: unknown[] = [userId];
        const clauses = ["(j.owner_id = $1 OR j.visibility = 'public')"];
        const bind = (value: unknown): string => {
            values.push(value);
            return `$${String(values.length)}`;
        };

        if (filters.authorId !== undefined) {
            clauses.push(`j.owner_id = ${bind(filters.authorId)}`);
        }
        if (filters.visibility !== undefined) {
            clauses.push(`j.visibility = ${bind(filters.visibility)}`);
        }
        if (filters.search !== undefined) {
            const value = bind(filters.search);
            clauses.push(
                `(strpos(lower(j.title), lower(${value})) > 0
                    OR strpos(lower(coalesce(j.summary, '')), lower(${value})) > 0)`,
            );
        }

        const where = clauses.join(" AND ");
        const count = await this.database.query(
            `SELECT count(*) AS total FROM journeys AS j WHERE ${where}`,
            [...values],
        );
        const total = numberField(count.rows[0] ?? {}, "total");

        const sortColumn = {
            createdAt: "j.created_at",
            title: "j.title",
            stageCount: "stage_count",
            commentCount: "comment_count",
        }[filters.sort];
        const limit = bind(filters.perPage);
        const offset = bind((filters.page - 1) * filters.perPage);
        const result = await this.database.query(
            `${JOURNEY_SELECT}
            WHERE ${where}
            ORDER BY ${sortColumn} ${filters.direction.toUpperCase()}, j.id ASC
            LIMIT ${limit} OFFSET ${offset}`,
            values,
        );

        return {
            data: result.rows.map(journeyFromRow),
            meta: paginationMeta(filters.page, filters.perPage, total),
        };
    }

    async findJourney(id: string): Promise<Journey | undefined> {
        const result = await this.database.query(
            `${JOURNEY_SELECT} WHERE j.id = $1`,
            [id],
        );
        const row = result.rows[0];

        return row === undefined ? undefined : journeyFromRow(row);
    }

    async updateJourney(
        id: string,
        input: {
            readonly title?: string;
            readonly summary?: string | null;
            readonly tags?: readonly string[];
            readonly visibility?: "private" | "public";
        },
    ): Promise<Journey | undefined> {
        const values: Record<string, unknown> = {
            updated_at: new Date(),
        };

        if (input.title !== undefined) values["title"] = input.title;
        if (input.summary !== undefined) values["summary"] = input.summary;
        if (input.tags !== undefined) values["tags"] = [...input.tags];
        if (input.visibility !== undefined) {
            values["visibility"] = input.visibility;
        }

        const result = await this.database.table("journeys")
            .where("id", id)
            .update(values);

        return result.rowCount === 0 ? undefined : this.findJourney(id);
    }

    async updateJourneyCover(
        id: string,
        fileName: string,
    ): Promise<Journey | undefined> {
        const result = await this.database.table("journeys")
            .where("id", id)
            .update({
                cover_file_name: fileName,
                updated_at: new Date(),
            });

        return result.rowCount === 0 ? undefined : this.findJourney(id);
    }

    async deleteJourney(id: string): Promise<boolean> {
        const result = await this.database.table("journeys")
            .where("id", id)
            .delete();

        return result.rowCount > 0;
    }

    async listStages(
        journeyId: string,
        pagination: Pagination,
    ): Promise<Page<Stage>> {
        const query = this.database.table("stages as s")
            .select(
                "s.id as id",
                "s.journey_id as journey_id",
                "s.title as title",
                "s.description as description",
                "s.location as location",
                "s.visited_on as visited_on",
                "s.photo_file_name as photo_file_name",
                "s.position as position",
                "s.created_at as created_at",
                "s.updated_at as updated_at",
                "author.id as author_id",
                "author.display_name as author_name",
                "author.avatar_file_name as author_avatar_file_name",
            )
            .join("journeys as j", "j.id", "=", "s.journey_id")
            .join("users as author", "author.id", "=", "j.owner_id")
            .where("s.journey_id", journeyId)
            .orderBy("s.position")
            .orderBy("s.created_at");
        const page = await query.paginate(
            pagination.page,
            pagination.perPage,
        );

        return {
            data: page.data.map(stageFromRow),
            meta: page.meta,
        };
    }

    async getJourneyStages(journeyId: string): Promise<readonly Stage[]> {
        const rows = await this.database.query(
            `${STAGE_SELECT}
            WHERE s.journey_id = $1
            ORDER BY s.position ASC, s.created_at ASC`,
            [journeyId],
        );

        return rows.rows.map(stageFromRow);
    }

    async createStage(input: {
        readonly journeyId: string;
        readonly title: string;
        readonly description: string | null;
        readonly location: string | null;
        readonly visitedOn: string | null;
        readonly position?: number;
    }): Promise<Stage> {
        return this.database.transaction(async (transaction) => {
            await transaction.query(
                "SELECT id FROM journeys WHERE id = $1 FOR UPDATE",
                [input.journeyId],
            );

            let position = input.position;

            if (position === undefined) {
                const last = await transaction.table("stages")
                    .where("journey_id", input.journeyId)
                    .aggregate("max", "position", "max_position")
                    .first();
                let maximum = -1;

                if (
                    last !== undefined
                    && field(last, "max_position") !== null
                ) {
                    maximum = numberField(last, "max_position");
                }

                position = maximum + 1;
            }

            const result = await transaction.table("stages")
                .returning("id")
                .insert({
                    id: randomUUID(),
                    journey_id: input.journeyId,
                    title: input.title,
                    description: input.description,
                    location: input.location,
                    visited_on: input.visitedOn,
                    photo_file_name: null,
                    position,
                });
            const row = result.rows[0];

            if (row === undefined) {
                throw new Error("Stage insert returned no row");
            }

            const inserted = await transaction.query(
                `${STAGE_SELECT}
                WHERE s.journey_id = $1 AND s.id = $2`,
                [input.journeyId, stringField(row, "id")],
            );
            const stageRow = inserted.rows[0];

            if (stageRow === undefined) {
                throw new Error("Inserted stage could not be reloaded");
            }

            return stageFromRow(stageRow);
        });
    }

    async findStage(
        journeyId: string,
        id: string,
    ): Promise<Stage | undefined> {
        const result = await this.database.query(
            `${STAGE_SELECT}
            WHERE s.journey_id = $1 AND s.id = $2`,
            [journeyId, id],
        );
        const row = result.rows[0];

        return row === undefined ? undefined : stageFromRow(row);
    }

    async updateStagePhoto(
        journeyId: string,
        id: string,
        fileName: string,
    ): Promise<Stage | undefined> {
        const result = await this.database.table("stages")
            .where("journey_id", journeyId)
            .where("id", id)
            .update({
                photo_file_name: fileName,
                updated_at: new Date(),
            });

        return result.rowCount === 0
            ? undefined
            : this.findStage(journeyId, id);
    }

    async updateStage(
        journeyId: string,
        id: string,
        input: {
            readonly title?: string;
            readonly description?: string | null;
            readonly location?: string | null;
            readonly visitedOn?: string | null;
            readonly position?: number;
        },
    ): Promise<Stage | undefined> {
        const values: Record<string, unknown> = { updated_at: new Date() };

        if (input.title !== undefined) values["title"] = input.title;
        if (input.description !== undefined) {
            values["description"] = input.description;
        }
        if (input.location !== undefined) values["location"] = input.location;
        if (input.visitedOn !== undefined) {
            values["visited_on"] = input.visitedOn;
        }
        if (input.position !== undefined) values["position"] = input.position;

        const result = await this.database.table("stages")
            .where("journey_id", journeyId)
            .where("id", id)
            .update(values);

        return result.rowCount === 0
            ? undefined
            : this.findStage(journeyId, id);
    }

    async deleteStage(journeyId: string, id: string): Promise<boolean> {
        const result = await this.database.table("stages")
            .where("journey_id", journeyId)
            .where("id", id)
            .delete();

        return result.rowCount > 0;
    }

    async listComments(
        journeyId: string,
        pagination: Pagination,
    ): Promise<Page<Comment>> {
        const query = this.database.table("comments as c")
            .select(
                "c.id as id",
                "c.journey_id as journey_id",
                "c.author_id as author_id",
                "c.body as body",
                "c.created_at as created_at",
                "c.updated_at as updated_at",
                "author.display_name as author_name",
            )
            .join("users as author", "author.id", "=", "c.author_id")
            .where("c.journey_id", journeyId)
            .whereNull("c.deleted_at")
            .orderBy("c.created_at");
        const page = await query.paginate(
            pagination.page,
            pagination.perPage,
        );

        return {
            data: page.data.map(commentFromRow),
            meta: page.meta,
        };
    }

    async getJourneyComments(
        journeyId: string,
    ): Promise<readonly Comment[]> {
        const result = await this.database.query(
            `${COMMENT_SELECT}
            WHERE c.journey_id = $1 AND c.deleted_at IS NULL
            ORDER BY c.created_at ASC`,
            [journeyId],
        );

        return result.rows.map(commentFromRow);
    }

    async createComment(input: {
        readonly journeyId: string;
        readonly authorId: string;
        readonly body: string;
    }): Promise<Comment> {
        const result = await this.database.table("comments")
            .returning("id")
            .insert({
                id: randomUUID(),
                journey_id: input.journeyId,
                author_id: input.authorId,
                body: input.body,
            });
        const row = result.rows[0];

        if (row === undefined) {
            throw new Error("Comment insert returned no row");
        }

        const comment = await this.findComment(stringField(row, "id"));

        if (comment === undefined) {
            throw new Error("Inserted comment could not be reloaded");
        }

        return comment;
    }

    async findComment(id: string): Promise<CommentAccess | undefined> {
        const result = await this.database.query(
            `${COMMENT_ACCESS_SELECT}
            WHERE c.id = $1 AND c.deleted_at IS NULL`,
            [id],
        );
        const row = result.rows[0];

        if (row === undefined) {
            return undefined;
        }

        return {
            ...commentFromRow(row),
            journeyOwnerId: stringField(row, "owner_id"),
        };
    }

    async updateComment(
        id: string,
        authorId: string,
        body: string,
    ): Promise<Comment | undefined> {
        const result = await this.database.table("comments")
            .where("id", id)
            .where("author_id", authorId)
            .whereNull("deleted_at")
            .update({ body, updated_at: new Date() });

        if (result.rowCount === 0) {
            return undefined;
        }

        const comment = await this.findComment(id);
        return comment;
    }

    async deleteComment(id: string): Promise<boolean> {
        const result = await this.database.table("comments")
            .where("id", id)
            .whereNull("deleted_at")
            .update({ deleted_at: new Date() });

        return result.rowCount > 0;
    }

    async getMetrics(): Promise<Metrics> {
        const [accounts, journeys, stages, comments] = await Promise.all([
            this.database.table("users").count(),
            this.database.table("journeys").count(),
            this.database.table("stages").count(),
            this.database.table("comments").whereNull("deleted_at").count(),
        ]);

        return { accounts, journeys, stages, comments };
    }

    toPublicAccount(account: AccountCredentials): Account {
        return publicAccount(account);
    }
}
