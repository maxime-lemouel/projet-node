import { randomUUID } from "node:crypto";

import type { Database, Page } from "@carnet/framework";

interface AccountRow {
    readonly id: string;
    readonly email: string;
    readonly display_name: string;
    readonly password_hash: string;
    readonly role: string;
    readonly created_at: Date | string;
}

interface JourneyRow {
    readonly id: string;
    readonly owner_id: string;
    readonly title: string;
    readonly description: string | null;
    readonly visibility: "private" | "public";
    readonly created_at: Date | string;
    readonly updated_at: Date | string;
}

interface StageRow {
    readonly id: string;
    readonly journey_id: string;
    readonly title: string;
    readonly description: string | null;
    readonly location: string | null;
    readonly visited_on: string | null;
    readonly position: number;
    readonly created_at: Date | string;
    readonly updated_at: Date | string;
}

interface CommentRow {
    readonly id: string;
    readonly stage_id: string;
    readonly author_id: string;
    readonly body: string;
    readonly created_at: Date | string;
    readonly updated_at: Date | string;
    readonly author_name: string;
}

export interface Account {
    readonly id: string;
    readonly email: string;
    readonly displayName: string;
    readonly role: string;
    readonly createdAt: string;
}

export interface AccountCredentials extends Account {
    readonly passwordHash: string;
}

export interface Journey {
    readonly id: string;
    readonly ownerId: string;
    readonly title: string;
    readonly description: string | null;
    readonly visibility: "private" | "public";
    readonly createdAt: string;
    readonly updatedAt: string;
}

export interface Stage {
    readonly id: string;
    readonly journeyId: string;
    readonly title: string;
    readonly description: string | null;
    readonly location: string | null;
    readonly visitedOn: string | null;
    readonly position: number;
    readonly createdAt: string;
    readonly updatedAt: string;
}

export interface Comment {
    readonly id: string;
    readonly stageId: string;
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
    readonly visibility?: "private" | "public";
    readonly sort: "createdAt" | "updatedAt" | "title";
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
    createJourney(input: {
        readonly ownerId: string;
        readonly title: string;
        readonly description: string | null;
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
            readonly description?: string | null;
            readonly visibility?: "private" | "public";
        },
    ): Promise<Journey | undefined>;
    deleteJourney(id: string): Promise<boolean>;
    listStages(
        journeyId: string,
        pagination: Pagination,
    ): Promise<Page<Stage>>;
    createStage(input: {
        readonly journeyId: string;
        readonly title: string;
        readonly description: string | null;
        readonly location: string | null;
        readonly visitedOn: string | null;
        readonly position?: number;
    }): Promise<Stage>;
    findStage(journeyId: string, id: string): Promise<Stage | undefined>;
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
        stageId: string,
        pagination: Pagination,
    ): Promise<Page<Comment>>;
    createComment(input: {
        readonly stageId: string;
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
    countStages(journeyId: string): Promise<number>;
    countJourneyComments(journeyId: string): Promise<number>;
    toPublicAccount(account: AccountCredentials): Account;
}

function iso(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : value;
}

function accountFromRow(row: AccountRow): AccountCredentials {
    return {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        passwordHash: row.password_hash,
        role: row.role,
        createdAt: iso(row.created_at),
    };
}

function publicAccount(account: AccountCredentials): Account {
    return {
        id: account.id,
        email: account.email,
        displayName: account.displayName,
        role: account.role,
        createdAt: account.createdAt,
    };
}

function journeyFromRow(row: JourneyRow): Journey {
    return {
        id: row.id,
        ownerId: row.owner_id,
        title: row.title,
        description: row.description,
        visibility: row.visibility,
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at),
    };
}

function stageFromRow(row: StageRow): Stage {
    return {
        id: row.id,
        journeyId: row.journey_id,
        title: row.title,
        description: row.description,
        location: row.location,
        visitedOn: row.visited_on,
        position: row.position,
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at),
    };
}

function commentFromRow(row: CommentRow): Comment {
    return {
        id: row.id,
        stageId: row.stage_id,
        authorId: row.author_id,
        authorName: row.author_name,
        body: row.body,
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at),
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
            )
            .where("email", email)
            .first<AccountRow>();

        return row === undefined ? undefined : accountFromRow(row);
    }

    async findAccountById(id: string): Promise<Account | undefined> {
        const row = await this.database.table("users")
            .select("id", "email", "display_name", "role", "created_at")
            .where("id", id)
            .first<Omit<AccountRow, "password_hash">>();

        if (row === undefined) {
            return undefined;
        }

        return {
            id: row.id,
            email: row.email,
            displayName: row.display_name,
            role: row.role,
            createdAt: iso(row.created_at),
        };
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
            )
            .insert<AccountRow>({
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
            .returning("id", "email", "display_name", "role", "created_at")
            .update<Omit<AccountRow, "password_hash">>({
                display_name: displayName,
            });
        const row = result.rows[0];

        if (row === undefined) {
            return undefined;
        }

        return {
            id: row.id,
            email: row.email,
            displayName: row.display_name,
            role: row.role,
            createdAt: iso(row.created_at),
        };
    }

    async createJourney(input: {
        readonly ownerId: string;
        readonly title: string;
        readonly description: string | null;
        readonly visibility: "private" | "public";
    }): Promise<Journey> {
        const result = await this.database.table("journeys")
            .returning(
                "id",
                "owner_id",
                "title",
                "description",
                "visibility",
                "created_at",
                "updated_at",
            )
            .insert<JourneyRow>({
                id: randomUUID(),
                owner_id: input.ownerId,
                title: input.title,
                description: input.description,
                visibility: input.visibility,
            });
        const row = result.rows[0];

        if (row === undefined) {
            throw new Error("Journey insert returned no row");
        }

        return journeyFromRow(row);
    }

    async listJourneys(
        userId: string,
        filters: JourneyFilters,
    ): Promise<Page<Journey>> {
        const query = this.database.table("journeys")
            .select(
                "id",
                "owner_id",
                "title",
                "description",
                "visibility",
                "created_at",
                "updated_at",
            )
            .where((group) => {
                group.where("owner_id", userId)
                    .orWhere("visibility", "public");
            });

        if (filters.visibility !== undefined) {
            query.where("visibility", filters.visibility);
        }

        if (filters.search !== undefined) {
            query.where("title", "ilike", `%${filters.search}%`);
        }

        const sortColumn = {
            createdAt: "created_at",
            updatedAt: "updated_at",
            title: "title",
        }[filters.sort];
        const page = await query.orderBy(sortColumn, "desc")
            .orderBy("id", "asc")
            .paginate<JourneyRow>(filters.page, filters.perPage);

        return {
            data: page.data.map(journeyFromRow),
            meta: page.meta,
        };
    }

    async findJourney(id: string): Promise<Journey | undefined> {
        const row = await this.database.table("journeys")
            .select(
                "id",
                "owner_id",
                "title",
                "description",
                "visibility",
                "created_at",
                "updated_at",
            )
            .where("id", id)
            .first<JourneyRow>();

        return row === undefined ? undefined : journeyFromRow(row);
    }

    async updateJourney(
        id: string,
        input: {
            readonly title?: string;
            readonly description?: string | null;
            readonly visibility?: "private" | "public";
        },
    ): Promise<Journey | undefined> {
        const values: Record<string, unknown> = {
            updated_at: new Date(),
        };

        if (input.title !== undefined) {
            values["title"] = input.title;
        }

        if (input.description !== undefined) {
            values["description"] = input.description;
        }

        if (input.visibility !== undefined) {
            values["visibility"] = input.visibility;
        }

        const result = await this.database.table("journeys")
            .where("id", id)
            .returning(
                "id",
                "owner_id",
                "title",
                "description",
                "visibility",
                "created_at",
                "updated_at",
            )
            .update<JourneyRow>(values);
        const row = result.rows[0];

        return row === undefined ? undefined : journeyFromRow(row);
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
        const page = await this.database.table("stages")
            .select(
                "id",
                "journey_id",
                "title",
                "description",
                "location",
                "visited_on",
                "position",
                "created_at",
                "updated_at",
            )
            .where("journey_id", journeyId)
            .orderBy("position")
            .orderBy("created_at")
            .paginate<StageRow>(pagination.page, pagination.perPage);

        return {
            data: page.data.map(stageFromRow),
            meta: page.meta,
        };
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
                    .first<{ readonly max_position: number | string | null }>();

                position = Number(last?.max_position ?? -1) + 1;
            }

            const result = await transaction.table("stages")
                .returning(
                    "id",
                    "journey_id",
                    "title",
                    "description",
                    "location",
                    "visited_on",
                    "position",
                    "created_at",
                    "updated_at",
                )
                .insert<StageRow>({
                    id: randomUUID(),
                    journey_id: input.journeyId,
                    title: input.title,
                    description: input.description,
                    location: input.location,
                    visited_on: input.visitedOn,
                    position,
                });
            const row = result.rows[0];

            if (row === undefined) {
                throw new Error("Stage insert returned no row");
            }

            return stageFromRow(row);
        });
    }

    async findStage(
        journeyId: string,
        id: string,
    ): Promise<Stage | undefined> {
        const row = await this.database.table("stages")
            .select(
                "id",
                "journey_id",
                "title",
                "description",
                "location",
                "visited_on",
                "position",
                "created_at",
                "updated_at",
            )
            .where("journey_id", journeyId)
            .where("id", id)
            .first<StageRow>();

        return row === undefined ? undefined : stageFromRow(row);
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
            .returning(
                "id",
                "journey_id",
                "title",
                "description",
                "location",
                "visited_on",
                "position",
                "created_at",
                "updated_at",
            )
            .update<StageRow>(values);
        const row = result.rows[0];

        return row === undefined ? undefined : stageFromRow(row);
    }

    async deleteStage(journeyId: string, id: string): Promise<boolean> {
        const result = await this.database.table("stages")
            .where("journey_id", journeyId)
            .where("id", id)
            .delete();

        return result.rowCount > 0;
    }

    async listComments(
        stageId: string,
        pagination: Pagination,
    ): Promise<Page<Comment>> {
        const page = await this.database.table("comments as c")
            .select(
                "c.id as id",
                "c.stage_id as stage_id",
                "c.author_id as author_id",
                "c.body as body",
                "c.created_at as created_at",
                "c.updated_at as updated_at",
                "u.display_name as author_name",
            )
            .join("users as u", "u.id", "=", "c.author_id")
            .where("c.stage_id", stageId)
            .orderBy("c.created_at")
            .paginate<CommentRow>(pagination.page, pagination.perPage);

        return {
            data: page.data.map(commentFromRow),
            meta: page.meta,
        };
    }

    async createComment(input: {
        readonly stageId: string;
        readonly authorId: string;
        readonly body: string;
    }): Promise<Comment> {
        const result = await this.database.table("comments")
            .returning("id", "stage_id", "author_id", "body", "created_at", "updated_at")
            .insert<Omit<CommentRow, "author_name">>({
                id: randomUUID(),
                stage_id: input.stageId,
                author_id: input.authorId,
                body: input.body,
            });
        const row = result.rows[0];

        if (row === undefined) {
            throw new Error("Comment insert returned no row");
        }

        const comment = await this.findComment(row.id);

        if (comment === undefined) {
            throw new Error("Inserted comment could not be reloaded");
        }

        return comment;
    }

    async findComment(id: string): Promise<CommentAccess | undefined> {
        const row = await this.database.table("comments as c")
            .select(
                "c.id as id",
                "c.stage_id as stage_id",
                "c.author_id as author_id",
                "c.body as body",
                "c.created_at as created_at",
                "c.updated_at as updated_at",
                "u.display_name as author_name",
                "j.owner_id as journey_owner_id",
            )
            .join("users as u", "u.id", "=", "c.author_id")
            .join("stages as s", "s.id", "=", "c.stage_id")
            .join("journeys as j", "j.id", "=", "s.journey_id")
            .where("c.id", id)
            .first<CommentRow & { readonly journey_owner_id: string }>();

        if (row === undefined) {
            return undefined;
        }

        return {
            ...commentFromRow(row),
            journeyOwnerId: row.journey_owner_id,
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
            .returning("id")
            .update({ body, updated_at: new Date() });
        const row = result.rows[0];

        return row === undefined ? undefined : this.findComment(id);
    }

    async deleteComment(id: string): Promise<boolean> {
        const result = await this.database.table("comments")
            .where("id", id)
            .delete();

        return result.rowCount > 0;
    }

    async countStages(journeyId: string): Promise<number> {
        return this.database.table("stages")
            .where("journey_id", journeyId)
            .count();
    }

    async countJourneyComments(journeyId: string): Promise<number> {
        return this.database.table("comments as c")
            .join("stages as s", "s.id", "=", "c.stage_id")
            .where("s.journey_id", journeyId)
            .count();
    }

    toPublicAccount(account: AccountCredentials): Account {
        return publicAccount(account);
    }
}
