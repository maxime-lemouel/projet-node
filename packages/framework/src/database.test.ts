import { afterEach, describe, expect, it, vi } from "vitest";

const postgresMocks = vi.hoisted(() => {
    const client = {
        query: vi.fn(async () => ({ rows: [{ id: 2 }], rowCount: 1 })),
        release: vi.fn(),
    };
    const pool = {
        query: vi.fn(async () => ({ rows: [{ id: 1 }], rowCount: 1 })),
        connect: vi.fn(async () => client),
        end: vi.fn(async () => {}),
        on: vi.fn(),
    };

    return {
        Pool: vi.fn(function PoolMock() {
            return pool;
        }),
        pool,
        client,
    };
});

vi.mock("pg", () => ({
    default: { Pool: postgresMocks.Pool },
}));

import {
    createDatabase,
    type ClientLike,
    type PoolLike,
} from "./database.js";
import { createKernel, type Kernel } from "./kernel.js";
import type { QueryResultLike } from "./query-builder.js";
import { Route } from "./router.js";
import type { DatabaseConfig, FrameworkConfig } from "./types.js";

const dbConfig: DatabaseConfig = {
    host: "localhost",
    port: 5432,
    database: "carnet",
    user: "carnet",
    password: "secret",
    maxConnections: 5,
    idleTimeoutMs: 1000,
    connectionTimeoutMs: 1000,
};

const empty: QueryResultLike = { rows: [], rowCount: 0 };

describe("PostgreSQL pool adapter", () => {
    it("maps configuration and wraps pool and client operations", async () => {
        const db = createDatabase(dbConfig);

        await db.connect();
        await expect(db.query("SELECT $1", [42])).resolves.toEqual({
            rows: [{ id: 1 }],
            rowCount: 1,
        });
        await db.transaction(async (transaction) => {
            await transaction.query("UPDATE users SET id = $1", [42]);
        });
        await db.close();

        expect(postgresMocks.Pool).toHaveBeenCalledWith({
            host: dbConfig.host,
            port: dbConfig.port,
            database: dbConfig.database,
            user: dbConfig.user,
            password: dbConfig.password,
            max: dbConfig.maxConnections,
            idleTimeoutMillis: dbConfig.idleTimeoutMs,
            connectionTimeoutMillis: dbConfig.connectionTimeoutMs,
        });
        expect(postgresMocks.pool.query).toHaveBeenNthCalledWith(
            1,
            "SELECT 1",
            [],
        );
        expect(postgresMocks.pool.query).toHaveBeenNthCalledWith(
            2,
            "SELECT $1",
            [42],
        );
        expect(postgresMocks.pool.connect).toHaveBeenCalledOnce();
        expect(postgresMocks.client.query.mock.calls).toEqual([
            ["BEGIN", []],
            ["UPDATE users SET id = $1", [42]],
            ["COMMIT", []],
        ]);
        expect(postgresMocks.client.release).toHaveBeenCalledWith(false);
        expect(postgresMocks.pool.end).toHaveBeenCalledOnce();
    });
});

interface FakePool extends PoolLike {
    readonly log: string[];
    readonly releases: boolean[];
    readonly errorListeners: Array<(error: Error) => void>;
    ended: boolean;
    failOn: string | undefined;
    failConnect: boolean;
    failEnd: boolean;
}

function createFakePool(): FakePool {
    const log: string[] = [];
    const releases: boolean[] = [];
    const errorListeners: Array<(error: Error) => void> = [];
    const run = (
        pool: { failOn: string | undefined },
        prefix: string,
        text: string,
    ): Promise<QueryResultLike> => {
        log.push(`${prefix}${text}`);
        return pool.failOn !== undefined && text.startsWith(pool.failOn)
            ? Promise.reject(new Error(`fail ${text}`))
            : Promise.resolve(empty);
    };
    const pool: FakePool = {
        log,
        releases,
        errorListeners,
        ended: false,
        failOn: undefined,
        failConnect: false,
        failEnd: false,
        query: (text) => run(pool, "pool:", text),
        connect: () => pool.failConnect
            ? Promise.reject(new Error("fail connect"))
            : Promise.resolve<ClientLike>({
                query: (text) => run(pool, "client:", text),
                release: (destroy) => {
                    releases.push(destroy === true);
                },
            }),
        end: () => {
            pool.ended = true;
            return pool.failEnd
                ? Promise.reject(new Error("fail end"))
                : Promise.resolve();
        },
        on: (_event, listener) => {
            errorListeners.push(listener);
            return pool;
        },
    };

    return pool;
}

describe("Database", () => {
    it("must be connected before use", async () => {
        const db = createDatabase(dbConfig, createFakePool);

        await expect(db.query("SELECT 1")).rejects.toThrow("not connected");
        await expect(db.transaction(() => Promise.resolve())).rejects
            .toThrow("not connected");
    });

    it("connect() pings the database and close() ends the pool once", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        expect(db.isConnected).toBe(true);
        expect(pool.log).toEqual(["pool:SELECT 1"]);
        await expect(db.connect()).rejects.toThrow("already connected");

        await db.close();
        await db.close();
        expect(pool.ended).toBe(true);
        expect(db.isConnected).toBe(false);
    });

    it("connect() closes the pool and rethrows when the database is down", async () => {
        const pool = createFakePool();

        pool.failOn = "SELECT 1";
        pool.failEnd = true;

        const db = createDatabase(dbConfig, () => pool);

        await expect(db.connect()).rejects.toThrow("fail SELECT 1");
        expect(pool.ended).toBe(true);
        expect(db.isConnected).toBe(false);
    });

    it("logs errors emitted by the pool", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);
        const error = new Error("idle client failed");
        const log = vi.spyOn(console, "error").mockImplementation(() => {});

        try {
            await db.connect();
            const listener = pool.errorListeners[0];

            if (listener === undefined) {
                throw new Error("Expected the pool error listener");
            }

            listener(error);
            expect(log).toHaveBeenCalledWith(
                "Database pool error: idle client failed",
            );
        } finally {
            log.mockRestore();
            await db.close();
        }
    });

    it("clears the connected state even when closing the pool fails", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        pool.failEnd = true;

        await expect(db.close()).rejects.toThrow("fail end");
        expect(db.isConnected).toBe(false);
        await expect(db.query("SELECT 1")).rejects.toThrow("not connected");
    });

    it("table() runs through the pool with bound values", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        await db.table("users").where("id", 1).get();
        expect(pool.log.at(-1)).toBe('pool:SELECT * FROM "users" WHERE "id" = $1');
    });
});

describe("transaction", () => {
    it("propagates a client connection failure without releasing a client", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        pool.failConnect = true;

        await expect(db.transaction(() => Promise.resolve()))
            .rejects.toThrow("fail connect");
        expect(pool.releases).toEqual([]);
    });

    it("rolls back when BEGIN fails", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        pool.failOn = "BEGIN";

        await expect(db.transaction(() => Promise.resolve()))
            .rejects.toThrow("fail BEGIN");
        expect(pool.log.slice(1)).toEqual([
            "client:BEGIN",
            "client:ROLLBACK",
        ]);
        expect(pool.releases).toEqual([false]);
    });

    it("commits on success and releases the client", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();

        const result = await db.transaction(async (trx) => {
            await trx.table("users").insert({ name: "a" });
            return "done";
        });

        expect(result).toBe("done");
        expect(pool.log.slice(1)).toEqual([
            "client:BEGIN",
            'client:INSERT INTO "users" ("name") VALUES ($1)',
            "client:COMMIT",
        ]);
        expect(pool.releases).toEqual([false]);
    });

    it("rolls back and rethrows when the work fails", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        await expect(db.transaction(async (trx) => {
            await trx.query("UPDATE x SET a = 1");
            throw new Error("boom");
        })).rejects.toThrow("boom");

        expect(pool.log.slice(1)).toEqual([
            "client:BEGIN",
            "client:UPDATE x SET a = 1",
            "client:ROLLBACK",
        ]);
        expect(pool.releases).toEqual([false]);
    });

    it("destroys the client when ROLLBACK itself fails", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        pool.failOn = "ROLLBACK";
        await expect(db.transaction(() => Promise.reject(new Error("boom"))))
            .rejects.toThrow("boom");
        expect(pool.releases).toEqual([true]);
    });

    it("rolls back when COMMIT fails", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        pool.failOn = "COMMIT";
        await expect(db.transaction(() => Promise.resolve(1))).rejects
            .toThrow("fail COMMIT");
        expect(pool.log.at(-1)).toBe("client:ROLLBACK");
    });

    it("refuses queries on a finished transaction", async () => {
        const db = createDatabase(dbConfig, createFakePool);

        await db.connect();

        let leaked: { query(text: string): Promise<unknown> } | undefined;

        await db.transaction((trx) => {
            leaked = trx;
            return Promise.resolve();
        });
        await expect(leaked?.query("SELECT 1")).rejects.toThrow("finished");
    });

    it("uses savepoints for nested transactions", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        await db.transaction(async (trx) => {
            await trx.transaction(() => Promise.resolve());
            await expect(trx.transaction(() => Promise.reject(new Error("x"))))
                .rejects.toThrow("x");
        });

        expect(pool.log.slice(2, -1)).toEqual([
            "client:SAVEPOINT carnet_sp_1",
            "client:RELEASE SAVEPOINT carnet_sp_1",
            "client:SAVEPOINT carnet_sp_2",
            "client:ROLLBACK TO SAVEPOINT carnet_sp_2",
        ]);
    });

    it("rolls back a nested transaction when releasing its savepoint fails", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);

        await db.connect();
        pool.failOn = "RELEASE SAVEPOINT";

        await db.transaction(async (trx) => {
            await expect(trx.transaction(() => Promise.resolve()))
                .rejects.toThrow("fail RELEASE SAVEPOINT");
        });

        expect(pool.log.slice(1)).toEqual([
            "client:BEGIN",
            "client:SAVEPOINT carnet_sp_1",
            "client:RELEASE SAVEPOINT carnet_sp_1",
            "client:ROLLBACK TO SAVEPOINT carnet_sp_1",
            "client:COMMIT",
        ]);
    });
});

describe("kernel integration", () => {
    const kernels: Kernel[] = [];

    afterEach(async () => {
        await Promise.all(kernels.splice(0).map((kernel) => kernel.stop()));
        Route.clear();
    });

    const config: FrameworkConfig = {
        server: {
            host: "127.0.0.1",
            port: 0,
            shutdownTimeoutMs: 250,
            trustProxy: false,
        },
        routing: { defaultVersion: "v1" },
        database: dbConfig,
    };

    function build(
        db: ReturnType<typeof createDatabase>,
        overrides: Partial<FrameworkConfig> = {},
    ): Kernel {
        const kernel = createKernel({
            config: { ...config, ...overrides },
            runChain: (middlewares, context, final) => final(context),
            serialize: (response) => Promise.resolve({
                status: response.status ?? 200,
                headers: {},
                body: new Uint8Array(),
            }),
            onBoot: () => db.connect(),
            onShutdown: () => db.close(),
        });

        kernels.push(kernel);
        return kernel;
    }

    it("opens the database on boot() and closes it on stop()", async () => {
        const pool = createFakePool();
        const db = createDatabase(dbConfig, () => pool);
        const kernel = build(db);

        expect(db.isConnected).toBe(false);
        await kernel.boot();
        expect(db.isConnected).toBe(true);
        await kernel.start();
        await kernel.stop();
        expect(db.isConnected).toBe(false);
        expect(pool.ended).toBe(true);
    });

    it("fails boot() when the database is unreachable", async () => {
        const pool = createFakePool();

        pool.failOn = "SELECT 1";

        const db = createDatabase(dbConfig, () => pool);

        await expect(build(db).boot()).rejects.toThrow("fail SELECT 1");
        expect(pool.ended).toBe(true);
    });

    it("refuses to boot with an invalid database section", async () => {
        const db = createDatabase(dbConfig, createFakePool);
        const kernel = build(db, {
            database: { ...dbConfig, port: 70000 },
        });

        await expect(kernel.boot()).rejects.toThrow(
            "database.port must be an integer between 1 and 65535",
        );
        expect(db.isConnected).toBe(false);
    });
});
