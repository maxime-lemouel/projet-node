import pg from "pg";

import {
    QueryBuilder,
    type QueryExecutor,
    type QueryResultLike,
} from "./query-builder.js";
import type { DatabaseConfig } from "./types.js";

/** Client réservé à une transaction (sous-ensemble de pg.PoolClient). */
export interface ClientLike extends QueryExecutor {
    release(destroy?: boolean): void;
}

/** Pool de connexions (sous-ensemble de pg.Pool, remplaçable dans les tests). */
export interface PoolLike extends QueryExecutor {
    connect(): Promise<ClientLike>;
    end(): Promise<void>;
    on(event: "error", listener: (error: Error) => void): unknown;
}

export type PoolFactory = (config: DatabaseConfig) => PoolLike;

const createPgPool: PoolFactory = (config) => {
    const pool = new pg.Pool({
        host: config.host,
        port: config.port,
        database: config.database,
        user: config.user,
        password: config.password,
        max: config.maxConnections,
        idleTimeoutMillis: config.idleTimeoutMs,
        connectionTimeoutMillis: config.connectionTimeoutMs,
    });

    return {
        query: async (text, values) => {
            const result = await pool.query(text, values);

            return { rows: result.rows, rowCount: result.rowCount };
        },
        connect: async () => {
            const client = await pool.connect();

            return {
                query: async (text, values) => {
                    const result = await client.query(text, values);

                    return { rows: result.rows, rowCount: result.rowCount };
                },
                release: (destroy) => client.release(destroy),
            };
        },
        end: () => pool.end(),
        on: (event, listener) => pool.on(event, listener),
    };
};

/** Requêtes exécutées à l'intérieur d'une transaction. */
export class Transaction implements QueryExecutor {
    private finished = false;

    private savepointCounter = 0;

    constructor(private readonly client: ClientLike) {}

    /** @internal Appelé par Database une fois COMMIT/ROLLBACK terminé. */
    close(): void {
        this.finished = true;
    }

    query(text: string, values: unknown[] = []): Promise<QueryResultLike> {
        if (this.finished) {
            return Promise.reject(
                new Error("Transaction is already finished"),
            );
        }

        return this.client.query(text, values);
    }

    table(name: string): QueryBuilder {
        return new QueryBuilder(this, name);
    }

    /** Transaction imbriquée, via SAVEPOINT : un échec n'annule que ce bloc. */
    async transaction<T>(
        work: (transaction: Transaction) => Promise<T>,
    ): Promise<T> {
        this.savepointCounter += 1;

        const name = `carnet_sp_${String(this.savepointCounter)}`;

        await this.query(`SAVEPOINT ${name}`);

        try {
            const result = await work(this);

            await this.query(`RELEASE SAVEPOINT ${name}`);
            return result;
        } catch (error) {
            await this.query(`ROLLBACK TO SAVEPOINT ${name}`);
            throw error;
        }
    }
}

export class Database implements QueryExecutor {
    private pool: PoolLike | undefined;

    constructor(
        private readonly config: DatabaseConfig,
        private readonly poolFactory: PoolFactory = createPgPool,
    ) {}

    get isConnected(): boolean {
        return this.pool !== undefined;
    }

    /**
     * Ouvre le pool et vérifie que la base répond.
     * À appeler depuis `onBoot` du kernel. Si la base est injoignable,
     * l'erreur remonte et le démarrage échoue (rien ne reste ouvert).
     */
    async connect(): Promise<void> {
        if (this.pool !== undefined) {
            throw new Error("Database is already connected");
        }

        const pool = this.poolFactory(this.config);

        // Sans écouteur, une erreur sur un client inactif ferait tomber le process.
        pool.on("error", (error) => {
            console.error(`Database pool error: ${error.message}`);
        });

        try {
            await pool.query("SELECT 1", []);
        } catch (error) {
            await pool.end().catch(() => {});
            throw error;
        }

        this.pool = pool;
    }

    /**
     * Ferme toutes les connexions. À appeler depuis `onShutdown`.
     * Sans effet si la base est déjà fermée.
     */
    async close(): Promise<void> {
        const pool = this.pool;

        if (pool === undefined) {
            return;
        }

        this.pool = undefined;
        await pool.end();
    }

    private requirePool(): PoolLike {
        if (this.pool === undefined) {
            throw new Error("Database is not connected");
        }

        return this.pool;
    }

    /** Requête SQL brute. Les valeurs passent obligatoirement par `values` ($1, $2…). */
    async query(
        text: string,
        values: unknown[] = [],
    ): Promise<QueryResultLike> {
        return this.requirePool().query(text, values);
    }

    table(name: string): QueryBuilder {
        return new QueryBuilder(this, name);
    }

    /**
     * Exécute `work` dans une transaction : COMMIT si elle réussit,
     * ROLLBACK si elle lève une erreur (l'erreur est relancée).
     */
    async transaction<T>(
        work: (transaction: Transaction) => Promise<T>,
    ): Promise<T> {
        const client = await this.requirePool().connect();
        const transaction = new Transaction(client);
        let destroyClient = false;

        try {
            await client.query("BEGIN", []);

            const result = await work(transaction);

            // Plus aucune requête possible après ce point, même non attendue.
            transaction.close();
            await client.query("COMMIT", []);
            return result;
        } catch (error) {
            transaction.close();

            try {
                await client.query("ROLLBACK", []);
            } catch {
                // Connexion dans un état inconnu : on ne la remet pas dans le pool.
                destroyClient = true;
            }

            throw error;
        } finally {
            client.release(destroyClient);
        }
    }
}

export function createDatabase(
    config: DatabaseConfig,
    poolFactory?: PoolFactory,
): Database {
    return new Database(config, poolFactory);
}
