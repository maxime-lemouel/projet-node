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
                avatar_file_name text,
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
                summary text,
                tags text[] NOT NULL DEFAULT '{}',
                cover_file_name text,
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
            `ALTER TABLE users
                ADD COLUMN IF NOT EXISTS avatar_file_name text`,
            [],
        );
        await transaction.query(
            `ALTER TABLE journeys
                ADD COLUMN IF NOT EXISTS summary text,
                ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}',
                ADD COLUMN IF NOT EXISTS cover_file_name text`,
            [],
        );
        await transaction.query(
            `DO $migration$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = current_schema()
                        AND table_name = 'journeys'
                        AND column_name = 'description'
                ) THEN
                    UPDATE journeys
                    SET summary = description
                    WHERE summary IS NULL AND description IS NOT NULL;
                END IF;
            END
            $migration$`,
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
                photo_file_name text,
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
                journey_id uuid NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
                author_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                body text NOT NULL,
                created_at timestamptz NOT NULL DEFAULT now(),
                updated_at timestamptz NOT NULL DEFAULT now(),
                deleted_at timestamptz
            )`,
            [],
        );
        await transaction.query(
            `ALTER TABLE comments
                ADD COLUMN IF NOT EXISTS journey_id uuid
                    REFERENCES journeys(id) ON DELETE CASCADE,
                ADD COLUMN IF NOT EXISTS deleted_at timestamptz`,
            [],
        );
        await transaction.query(
            `DO $migration$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = current_schema()
                        AND table_name = 'comments'
                        AND column_name = 'stage_id'
                ) THEN
                    UPDATE comments AS c
                    SET journey_id = s.journey_id
                    FROM stages AS s
                    WHERE s.id = c.stage_id AND c.journey_id IS NULL;

                    ALTER TABLE comments DROP COLUMN stage_id;
                END IF;

                ALTER TABLE comments
                    ALTER COLUMN journey_id SET NOT NULL;
            END
            $migration$`,
            [],
        );
        await transaction.query(
            `CREATE INDEX IF NOT EXISTS comments_journey_created_idx
                ON comments (journey_id, created_at)
                WHERE deleted_at IS NULL`,
            [],
        );
        await transaction.query(
            `ALTER TABLE stages
                ADD COLUMN IF NOT EXISTS photo_file_name text`,
            [],
        );
    });
}
