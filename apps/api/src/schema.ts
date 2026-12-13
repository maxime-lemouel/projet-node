import type { Database } from "@carnet/framework";

export async function initializeApplicationSchema(
    database: Database,
): Promise<void> {
    await database.transaction(async (transaction) => {
        await transaction.query(
            `CREATE TABLE IF NOT EXISTS users (
                id uuid PRIMARY KEY,
                email text NOT NULL,
                display_name text NOT NULL,
                password_hash text NOT NULL,
                role text NOT NULL DEFAULT 'user'
                    CHECK (role IN ('user', 'admin')),
                created_at timestamptz NOT NULL DEFAULT now()
            )`,
            [],
        );
        await transaction.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx
                ON users (lower(email))`,
            [],
        );
        await transaction.query(
            `CREATE TABLE IF NOT EXISTS journeys (
                id uuid PRIMARY KEY,
                owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title text NOT NULL,
                description text,
                visibility text NOT NULL DEFAULT 'private'
                    CHECK (visibility IN ('private', 'public')),
                created_at timestamptz NOT NULL DEFAULT now(),
                updated_at timestamptz NOT NULL DEFAULT now()
            )`,
            [],
        );
        await transaction.query(
            `CREATE INDEX IF NOT EXISTS journeys_owner_created_idx
                ON journeys (owner_id, created_at DESC)`,
            [],
        );
        await transaction.query(
            `CREATE TABLE IF NOT EXISTS stages (
                id uuid PRIMARY KEY,
                journey_id uuid NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
                title text NOT NULL,
                description text,
                location text,
                visited_on date,
                position integer NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now(),
                updated_at timestamptz NOT NULL DEFAULT now(),
                UNIQUE (journey_id, position)
            )`,
            [],
        );
        await transaction.query(
            `CREATE INDEX IF NOT EXISTS stages_journey_position_idx
                ON stages (journey_id, position)`,
            [],
        );
        await transaction.query(
            `CREATE TABLE IF NOT EXISTS comments (
                id uuid PRIMARY KEY,
                stage_id uuid NOT NULL REFERENCES stages(id) ON DELETE CASCADE,
                author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                body text NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now(),
                updated_at timestamptz NOT NULL DEFAULT now()
            )`,
            [],
        );
        await transaction.query(
            `CREATE INDEX IF NOT EXISTS comments_stage_created_idx
                ON comments (stage_id, created_at)`,
            [],
        );
    });
}
