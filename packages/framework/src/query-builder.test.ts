import { describe, expect, it } from "vitest";

import {
    QueryBuilder,
    quoteIdentifier,
    type QueryExecutor,
    type QueryResultLike,
} from "./query-builder.js";

interface Call {
    readonly text: string;
    readonly values: unknown[];
}

function createRecorder(
    responses: QueryResultLike[] = [],
): { executor: QueryExecutor; calls: Call[] } {
    const calls: Call[] = [];
    const queue = [...responses];

    return {
        calls,
        executor: {
            query(text, values) {
                calls.push({ text, values });
                return Promise.resolve(
                    queue.shift() ?? { rows: [], rowCount: 0 },
                );
            },
        },
    };
}

function table(name: string): { qb: QueryBuilder; calls: Call[] } {
    const { executor, calls } = createRecorder();

    return { qb: new QueryBuilder(executor, name), calls };
}

describe("identifiers", () => {
    it("quotes simple, dotted and star identifiers", () => {
        expect(quoteIdentifier("users")).toBe('"users"');
        expect(quoteIdentifier("users.id")).toBe('"users"."id"');
        expect(quoteIdentifier("public.users.id")).toBe(
            '"public"."users"."id"',
        );
        expect(quoteIdentifier("users.*")).toBe('"users".*');
    });

    it.each([
        "",
        "users; DROP TABLE users",
        'users"',
        "a b",
        "1abc",
        "a.b.c.d",
        "*.id",
        "name--",
        "x".repeat(64),
    ])("rejects %j", (identifier) => {
        expect(() => quoteIdentifier(identifier)).toThrow(
            "Invalid SQL identifier",
        );
    });

    it("rejects a bad table name when the builder is created", () => {
        expect(() => table("users; --")).toThrow("Invalid SQL identifier");
    });
});

describe("select", () => {
    it("selects everything by default", () => {
        const { qb } = table("users");

        expect(qb.toSQL()).toEqual({
            text: 'SELECT * FROM "users"',
            values: [],
        });
    });

    it("selects columns, aliases and distinct", () => {
        const { qb } = table("users as u");

        qb.select("u.id", "u.name as full_name").distinct();

        expect(qb.toSQL().text).toBe(
            'SELECT DISTINCT "u"."id", "u"."name" AS "full_name" FROM "users" AS "u"',
        );
    });

    it("rejects an injected column", () => {
        const { qb } = table("users");

        expect(() => qb.select("id, (SELECT 1)")).toThrow(
            "Invalid SQL identifier",
        );
    });
});

describe("where", () => {
    it("binds every value and never writes it in the SQL", () => {
        const { qb } = table("users");

        qb.where("name", "Robert'); DROP TABLE users;--")
            .where("age", ">=", 18);

        expect(qb.toSQL()).toEqual({
            text: 'SELECT * FROM "users" WHERE "name" = $1 AND "age" >= $2',
            values: ["Robert'); DROP TABLE users;--", 18],
        });
    });

    it("accepts an object of equalities", () => {
        const { qb } = table("users");

        qb.where({ active: true, role: "admin" });

        expect(qb.toSQL()).toEqual({
            text: 'SELECT * FROM "users" WHERE ("active" = $1 AND "role" = $2)',
            values: [true, "admin"],
        });
    });

    it("combines AND, OR and grouped conditions", () => {
        const { qb } = table("users");

        qb.where("active", true).where((group) => {
            group.where("role", "admin").orWhere("role", "editor");
        });

        expect(qb.toSQL()).toEqual({
            text: 'SELECT * FROM "users" WHERE "active" = $1 AND ("role" = $2 OR "role" = $3)',
            values: [true, "admin", "editor"],
        });
    });

    it("keeps OR precedence under control", () => {
        const { qb } = table("users");

        qb.where("a", 1).orWhere("b", 2);

        expect(qb.toSQL().text).toBe(
            'SELECT * FROM "users" WHERE "a" = $1 OR "b" = $2',
        );
    });

    it("supports in, not in, null, between and like", () => {
        const { qb } = table("users");

        qb.whereIn("id", [1, 2, 3])
            .whereNotIn("role", ["banned"])
            .whereNull("deleted_at")
            .whereNotNull("email")
            .whereBetween("age", 18, 65)
            .where("name", "ilike", "%an%");

        expect(qb.toSQL()).toEqual({
            text: 'SELECT * FROM "users" WHERE "id" IN ($1, $2, $3) AND "role" NOT IN ($4) AND "deleted_at" IS NULL AND "email" IS NOT NULL AND "age" BETWEEN $5 AND $6 AND "name" ILIKE $7',
            values: [1, 2, 3, "banned", 18, 65, "%an%"],
        });
    });

    it("turns = null and != null into IS NULL / IS NOT NULL", () => {
        const { qb } = table("users");

        qb.where("a", null).where("b", "!=", null);

        expect(qb.toSQL()).toEqual({
            text: 'SELECT * FROM "users" WHERE "a" IS NULL AND "b" IS NOT NULL',
            values: [],
        });
    });

    it("handles an empty IN list without invalid SQL", () => {
        const { qb } = table("users");

        qb.whereIn("id", []).whereNotIn("role", []);

        expect(qb.toSQL().text).toBe(
            'SELECT * FROM "users" WHERE FALSE AND TRUE',
        );
    });

    it("rejects undefined values, unknown operators and bad columns", () => {
        expect(() => table("users").qb.where("a", undefined).toSQL()).toThrow(
            "undefined",
        );
        const operatorBuilder = table("users").qb;

        expect(() => Reflect.apply(
            operatorBuilder.where,
            operatorBuilder,
            ["a", "; DROP", 1],
        ).toSQL()).toThrow(
            "Unsupported operator",
        );
        expect(() => table("users").qb.where("a b", 1).toSQL()).toThrow(
            "Invalid SQL identifier",
        );
        expect(() => table("users").qb.where("a", ">", null).toSQL()).toThrow(
            "null",
        );
        expect(() => table("users").qb.whereIn("a", [null]).toSQL()).toThrow(
            "null or undefined",
        );
        expect(() => table("users").qb.where({}).toSQL()).toThrow("empty");
    });
});

describe("joins", () => {
    it("builds inner, left and right joins with validated columns", () => {
        const { qb } = table("users as u");

        qb.select("u.id", "p.title")
            .join("posts as p", "p.user_id", "=", "u.id")
            .leftJoin("comments", "comments.post_id", "=", "p.id")
            .rightJoin("tags", "tags.post_id", "=", "p.id")
            .where("p.published", true);

        expect(qb.toSQL()).toEqual({
            text: 'SELECT "u"."id", "p"."title" FROM "users" AS "u" INNER JOIN "posts" AS "p" ON "p"."user_id" = "u"."id" LEFT JOIN "comments" ON "comments"."post_id" = "p"."id" RIGHT JOIN "tags" ON "tags"."post_id" = "p"."id" WHERE "p"."published" = $1',
            values: [true],
        });
    });

    it("rejects injected join clauses", () => {
        expect(() => table("users").qb.join("posts", "a = b OR 1", "=", "c"))
            .toThrow("Invalid SQL identifier");
        const qb = table("users").qb;

        expect(() => Reflect.apply(qb.join, qb, ["posts", "a", "OR", "c"]))
            .toThrow("Unsupported operator");
    });
});

describe("order, limit, offset", () => {
    it("orders and binds limit and offset", () => {
        const { qb } = table("users");

        qb.where("active", true)
            .orderBy("name")
            .orderBy("created_at", "desc")
            .limit(10)
            .offset(20);

        expect(qb.toSQL()).toEqual({
            text: 'SELECT * FROM "users" WHERE "active" = $1 ORDER BY "name" ASC, "created_at" DESC LIMIT $2 OFFSET $3',
            values: [true, 10, 20],
        });
    });

    it("rejects invalid directions, limits and offsets", () => {
        const qb = table("u").qb;

        expect(() => Reflect.apply(qb.orderBy, qb, ["a", "up"]))
            .toThrow("sort direction");
        expect(() => table("u").qb.orderBy("a; --")).toThrow(
            "Invalid SQL identifier",
        );
        expect(() => table("u").qb.limit(-1)).toThrow("limit");
        expect(() => table("u").qb.limit(1.5)).toThrow("limit");
        expect(() => table("u").qb.offset(Number.NaN)).toThrow("offset");
    });
});

describe("aggregates", () => {
    it("selects aggregates with group by and having", () => {
        const { qb } = table("orders");

        qb.select("customer_id")
            .aggregate("count", "*", "orders_count")
            .aggregate("sum", "total", "revenue")
            .where("status", "paid")
            .groupBy("customer_id")
            .having("sum", "total", ">", 100)
            .orderBy("revenue", "desc");

        expect(qb.toSQL()).toEqual({
            text: 'SELECT "customer_id", count(*) AS "orders_count", sum("total") AS "revenue" FROM "orders" WHERE "status" = $1 GROUP BY "customer_id" HAVING sum("total") > $2 ORDER BY "revenue" DESC',
            values: ["paid", 100],
        });
    });

    it("numbers having parameters before limit", () => {
        const { qb } = table("orders");

        qb.aggregate("count")
            .groupBy("customer_id")
            .having("count", "*", ">", 2)
            .limit(5);

        expect(qb.toSQL().values).toEqual([2, 5]);
    });

    it("rejects unknown functions and sum(*)", () => {
        const qb = table("t").qb;

        expect(() => Reflect.apply(qb.aggregate, qb, ["drop", "a"]))
            .toThrow("Unsupported aggregate");
        expect(() => table("t").qb.aggregate("sum", "*")).toThrow("sum(*)");
        expect(() => table("t").qb.aggregate("count", "a", "x y")).toThrow(
            "Invalid SQL identifier",
        );
    });

    it("count() converts PostgreSQL's string bigint to a number", async () => {
        const { executor, calls } = createRecorder([
            { rows: [{ value: "42" }], rowCount: 1 },
        ]);
        const qb = new QueryBuilder(executor, "users");

        expect(await qb.where("active", true).orderBy("id").limit(1).count())
            .toBe(42);
        // L'ordre et la limite ne font pas partie du comptage.
        expect(calls[0]).toEqual({
            text: 'SELECT count(*) AS "value" FROM "users" WHERE "active" = $1',
            values: [true],
        });
    });

    it("count() of a grouped query counts the groups", async () => {
        const { executor, calls } = createRecorder([
            { rows: [{ value: "3" }], rowCount: 1 },
        ]);
        const qb = new QueryBuilder(executor, "orders");

        await qb.select("customer_id").groupBy("customer_id").count();

        expect(calls[0]?.text).toBe(
            'SELECT count(*) AS "value" FROM (SELECT "customer_id" FROM "orders" GROUP BY "customer_id") AS "counted"',
        );
    });

    it("sum, avg, min, max read a scalar", async () => {
        const { executor, calls } = createRecorder([
            { rows: [{ value: "12.5" }], rowCount: 1 },
            { rows: [{ value: null }], rowCount: 1 },
            { rows: [{ value: 3 }], rowCount: 1 },
            { rows: [{ value: "z" }], rowCount: 1 },
        ]);
        const qb = new QueryBuilder(executor, "orders");

        expect(await qb.sum("total")).toBe(12.5);
        expect(await qb.avg("total")).toBeNull();
        expect(await qb.min("total")).toBe(3);
        expect(await qb.max("name")).toBe("z");
        expect(calls.map((call) => call.text)).toEqual([
            'SELECT sum("total") AS "value" FROM "orders"',
            'SELECT avg("total") AS "value" FROM "orders"',
            'SELECT min("total") AS "value" FROM "orders"',
            'SELECT max("name") AS "value" FROM "orders"',
        ]);
    });

    it("exists() wraps the query in EXISTS", async () => {
        const { executor, calls } = createRecorder([
            { rows: [{ value: true }], rowCount: 1 },
        ]);
        const qb = new QueryBuilder(executor, "users");

        expect(await qb.where("email", "a@b.fr").exists()).toBe(true);
        expect(calls[0]).toEqual({
            text: 'SELECT EXISTS (SELECT 1 FROM "users" WHERE "email" = $1) AS "value"',
            values: ["a@b.fr"],
        });
    });
});

describe("get, first, paginate", () => {
    it("get() returns the rows", async () => {
        const { executor } = createRecorder([
            { rows: [{ id: 1 }, { id: 2 }], rowCount: 2 },
        ]);

        expect(await new QueryBuilder(executor, "users").get()).toEqual([
            { id: 1 },
            { id: 2 },
        ]);
    });

    it("first() adds LIMIT 1 and returns undefined when empty", async () => {
        const { executor, calls } = createRecorder();
        const row = await new QueryBuilder(executor, "users")
            .where("id", 9)
            .first();

        expect(row).toBeUndefined();
        expect(calls[0]).toEqual({
            text: 'SELECT * FROM "users" WHERE "id" = $1 LIMIT $2',
            values: [9, 1],
        });
    });

    it("paginate() runs a count then a page query", async () => {
        const { executor, calls } = createRecorder([
            { rows: [{ value: "45" }], rowCount: 1 },
            { rows: [{ id: 21 }], rowCount: 1 },
        ]);
        const page = await new QueryBuilder(executor, "users")
            .where("active", true)
            .orderBy("id")
            .paginate(2, 20);

        expect(page).toEqual({
            data: [{ id: 21 }],
            meta: { page: 2, perPage: 20, total: 45, totalPages: 3 },
        });
        expect(calls[0]?.text).toBe(
            'SELECT count(*) AS "value" FROM "users" WHERE "active" = $1',
        );
        expect(calls[1]).toEqual({
            text: 'SELECT * FROM "users" WHERE "active" = $1 ORDER BY "id" ASC LIMIT $2 OFFSET $3',
            values: [true, 20, 20],
        });
    });

    it("paginate() rejects invalid page numbers and oversized pages", async () => {
        const { qb } = table("users");

        await expect(qb.paginate(0, 10)).rejects.toThrow("page");
        await expect(qb.paginate(1, 0)).rejects.toThrow("perPage");
        await expect(qb.paginate(1, 101)).rejects.toThrow("at most 100");
        await expect(qb.paginate(1, 500, 1000)).resolves.toBeDefined();
    });
});

describe("insert", () => {
    it("inserts one row with returning", async () => {
        const { executor, calls } = createRecorder([
            { rows: [{ id: 7 }], rowCount: 1 },
        ]);
        const result = await new QueryBuilder(executor, "users")
            .returning("id")
            .insert({ name: "Ana", age: 30 });

        expect(result).toEqual({ rows: [{ id: 7 }], rowCount: 1 });
        expect(calls[0]).toEqual({
            text: 'INSERT INTO "users" ("name", "age") VALUES ($1, $2) RETURNING "id"',
            values: ["Ana", 30],
        });
    });

    it("inserts several rows in one statement", async () => {
        const { executor, calls } = createRecorder();

        await new QueryBuilder(executor, "users").insert([
            { name: "a", age: 1 },
            { name: "b", age: 2 },
        ]);

        expect(calls[0]).toEqual({
            text: 'INSERT INTO "users" ("name", "age") VALUES ($1, $2), ($3, $4)',
            values: ["a", 1, "b", 2],
        });
    });

    it("rejects empty, inconsistent, undefined and injected inserts", async () => {
        const { executor, calls } = createRecorder();
        const users = (): QueryBuilder => new QueryBuilder(executor, "users");

        await expect(users().insert([])).rejects.toThrow("at least one row");
        await expect(users().insert({})).rejects.toThrow("at least one column");
        await expect(users().insert([{ a: 1 }, { b: 2 }])).rejects.toThrow(
            "same columns",
        );
        await expect(users().insert({ a: undefined })).rejects.toThrow(
            "undefined",
        );
        await expect(users().insert({ "a) VALUES (1); --": 1 })).rejects
            .toThrow("Invalid SQL identifier");
        expect(calls).toHaveLength(0);
    });
});

describe("update and delete", () => {
    it("updates with bound values and conditions", async () => {
        const { executor, calls } = createRecorder([
            { rows: [], rowCount: 2 },
        ]);
        const result = await new QueryBuilder(executor, "users")
            .where("role", "guest")
            .update({ active: false, note: null });

        expect(result.rowCount).toBe(2);
        expect(calls[0]).toEqual({
            text: 'UPDATE "users" SET "active" = $1, "note" = $2 WHERE "role" = $3',
            values: [false, null, "guest"],
        });
    });

    it("deletes with returning", async () => {
        const { executor, calls } = createRecorder([
            { rows: [{ id: 1 }], rowCount: 1 },
        ]);
        const result = await new QueryBuilder(executor, "users")
            .where("id", 1)
            .returning("id")
            .delete();

        expect(result.rows).toEqual([{ id: 1 }]);
        expect(calls[0]?.text).toBe(
            'DELETE FROM "users" WHERE "id" = $1 RETURNING "id"',
        );
    });

    it("refuses update and delete without a condition unless confirmed", async () => {
        const { executor, calls } = createRecorder();
        const users = (): QueryBuilder => new QueryBuilder(executor, "users");

        await expect(users().update({ a: 1 })).rejects.toThrow("every row");
        await expect(users().delete()).rejects.toThrow("every row");
        expect(calls).toHaveLength(0);

        await users().allRows().delete();
        expect(calls[0]?.text).toBe('DELETE FROM "users"');
    });

    it("refuses joins and aliases on mutations", async () => {
        const { executor } = createRecorder();

        await expect(
            new QueryBuilder(executor, "users")
                .join("posts", "posts.user_id", "=", "users.id")
                .where("id", 1)
                .delete(),
        ).rejects.toThrow("joins");
        await expect(
            new QueryBuilder(executor, "users as u").where("id", 1).delete(),
        ).rejects.toThrow("Invalid SQL identifier");
    });

    it("rejects an empty update and undefined values", async () => {
        const { executor } = createRecorder();
        const users = (): QueryBuilder =>
            new QueryBuilder(executor, "users").where("id", 1);

        await expect(users().update({})).rejects.toThrow("at least one column");
        await expect(users().update({ a: undefined })).rejects.toThrow(
            "undefined",
        );
    });
});
