/**
 * Query Builder pour PostgreSQL.
 *
 * Règle de sécurité unique : une valeur n'est jamais écrite dans le texte
 * SQL, elle est toujours transmise comme paramètre lié ($1, $2…).
 * Les noms de tables et de colonnes sont validés puis mis entre guillemets ;
 * les opérateurs, directions de tri et fonctions d'agrégat viennent de
 * listes fermées.
 */

export interface QueryResultLike {
    readonly rows: readonly Record<string, unknown>[];
    readonly rowCount: number | null;
}

/** Tout ce qui sait exécuter une requête paramétrée (pool, client, transaction). */
export interface QueryExecutor {
    query(
        text: string,
        values: unknown[],
    ): Promise<QueryResultLike>;
}

export interface CompiledQuery {
    readonly text: string;
    readonly values: readonly unknown[];
}

export interface MutationResult<T = Record<string, unknown>> {
    readonly rows: readonly T[];
    readonly rowCount: number;
}

export interface Page<T = Record<string, unknown>> {
    readonly data: readonly T[];
    readonly meta: {
        readonly page: number;
        readonly perPage: number;
        readonly total: number;
        readonly totalPages: number;
    };
}

export type ComparisonOperator =
    | "="
    | "<>"
    | "!="
    | "<"
    | "<="
    | ">"
    | ">="
    | "like"
    | "not like"
    | "ilike"
    | "not ilike";

export const COMPARISON_OPERATORS: readonly ComparisonOperator[] = [
    "=",
    "<>",
    "!=",
    "<",
    "<=",
    ">",
    ">=",
    "like",
    "not like",
    "ilike",
    "not ilike",
];

export type AggregateFunction = "count" | "sum" | "avg" | "min" | "max";

export const AGGREGATE_FUNCTIONS: readonly AggregateFunction[] = [
    "count",
    "sum",
    "avg",
    "min",
    "max",
];

export type SortDirection = "asc" | "desc";

const IDENTIFIER_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ALIAS_SYNTAX = /^(.+?)\s+as\s+([A-Za-z_][A-Za-z0-9_]*)$/i;
const MAX_IDENTIFIER_LENGTH = 63; // limite de PostgreSQL

function quoteSegment(segment: string, original: string): string {
    if (
        segment.length > MAX_IDENTIFIER_LENGTH
        || !IDENTIFIER_SEGMENT.test(segment)
    ) {
        throw new Error(`Invalid SQL identifier "${original}"`);
    }

    return `"${segment}"`;
}

/**
 * Valide et met entre guillemets un nom de colonne ou de table.
 * Accepte "col", "table.col", "schema.table.col", "*" et "table.*".
 */
export function quoteIdentifier(identifier: string): string {
    const segments = identifier.split(".");

    if (segments.length > 3) {
        throw new Error(`Invalid SQL identifier "${identifier}"`);
    }

    return segments.map((segment, index) => {
        if (segment === "*" && index === segments.length - 1 && index > 0) {
            return "*";
        }

        return quoteSegment(segment, identifier);
    }).join(".");
}

/** "users as u" → `"users" AS "u"` ; sans alias, simple quoting. */
function quoteWithAlias(expression: string): string {
    const match = ALIAS_SYNTAX.exec(expression.trim());

    if (match === null) {
        return quoteIdentifier(expression.trim());
    }

    const table = match[1];
    const alias = match[2];

    if (table === undefined || alias === undefined) {
        throw new Error(`Invalid SQL alias "${expression}"`);
    }

    return `${quoteIdentifier(table)} AS ${quoteSegment(alias, expression)}`;
}

function quoteColumnOrStar(column: string): string {
    return column === "*" ? "*" : quoteIdentifier(column);
}

function assertOperator(operator: string): string {
    const normalized = operator.trim().toLowerCase().replace(/\s+/g, " ");

    if (!COMPARISON_OPERATORS.some((candidate) => candidate === normalized)) {
        throw new Error(`Unsupported operator "${operator}"`);
    }

    return normalized === "!=" ? "<>" : normalized;
}

function assertPositiveInteger(value: number, name: string): number {
    if (!Number.isInteger(value) || value < 1) {
        throw new Error(`${name} must be a positive integer`);
    }

    return value;
}

function assertNonNegativeInteger(value: number, name: string): number {
    if (!Number.isInteger(value) || value < 0) {
        throw new Error(`${name} must be a non-negative integer`);
    }

    return value;
}

function assertDefined(value: unknown, column: string): void {
    if (value === undefined) {
        throw new Error(
            `Value for "${column}" is undefined (use null to match NULL)`,
        );
    }
}

/** Collecte des valeurs liées : chaque valeur reçoit son numéro $n. */
class Params {
    readonly values: unknown[] = [];

    add(value: unknown): string {
        this.values.push(value);
        return `$${String(this.values.length)}`;
    }
}

// -------------------------------------------------------------- conditions

type Node =
    | {
        readonly kind: "compare";
        readonly column: string;
        readonly operator: string;
        readonly value: unknown;
    }
    | {
        readonly kind: "in";
        readonly column: string;
        readonly values: readonly unknown[];
        readonly negate: boolean;
    }
    | {
        readonly kind: "null";
        readonly column: string;
        readonly negate: boolean;
    }
    | {
        readonly kind: "between";
        readonly column: string;
        readonly low: unknown;
        readonly high: unknown;
    }
    | { readonly kind: "group"; readonly group: ConditionGroup };

interface Condition {
    readonly boolean: "AND" | "OR";
    readonly node: Node;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object"
        && value !== null
        && !Array.isArray(value)
        && !(value instanceof Date)
        && !(value instanceof Uint8Array);
}

export type Value = unknown;

export class ConditionGroup {
    /** @internal */
    readonly conditions: Condition[] = [];

    where(callback: (group: ConditionGroup) => void): this;
    where(conditions: Readonly<Record<string, Value>>): this;
    where(column: string, value: Value): this;
    where(column: string, operator: ComparisonOperator, value: Value): this;
    where(...args: unknown[]): this {
        return this.add("AND", args);
    }

    orWhere(callback: (group: ConditionGroup) => void): this;
    orWhere(conditions: Readonly<Record<string, Value>>): this;
    orWhere(column: string, value: Value): this;
    orWhere(
        column: string,
        operator: ComparisonOperator,
        value: Value,
    ): this;
    orWhere(...args: unknown[]): this {
        return this.add("OR", args);
    }

    whereIn(column: string, values: readonly Value[]): this {
        this.conditions.push({
            boolean: "AND",
            node: { kind: "in", column, values, negate: false },
        });
        return this;
    }

    whereNotIn(column: string, values: readonly Value[]): this {
        this.conditions.push({
            boolean: "AND",
            node: { kind: "in", column, values, negate: true },
        });
        return this;
    }

    whereNull(column: string): this {
        this.conditions.push({
            boolean: "AND",
            node: { kind: "null", column, negate: false },
        });
        return this;
    }

    whereNotNull(column: string): this {
        this.conditions.push({
            boolean: "AND",
            node: { kind: "null", column, negate: true },
        });
        return this;
    }

    whereBetween(column: string, low: Value, high: Value): this {
        this.conditions.push({
            boolean: "AND",
            node: { kind: "between", column, low, high },
        });
        return this;
    }

    private add(boolean: "AND" | "OR", args: unknown[]): this {
        const [first, second, third] = args;

        if (args.length === 1 && typeof first === "function") {
            const group = new ConditionGroup();
            Reflect.apply(first, undefined, [group]);
            this.conditions.push({
                boolean,
                node: { kind: "group", group },
            });
            return this;
        }

        if (args.length === 1 && isRecord(first)) {
            const entries = Object.entries(first);

            if (entries.length === 0) {
                throw new Error("where() received an empty object");
            }

            const group = new ConditionGroup();

            for (const [column, value] of entries) {
                group.conditions.push({
                    boolean: "AND",
                    node: {
                        kind: "compare",
                        column,
                        operator: "=",
                        value,
                    },
                });
            }

            // Un objet est un bloc : (a = 1 AND b = 2), même après un OR.
            this.conditions.push({
                boolean,
                node: { kind: "group", group },
            });
            return this;
        }

        if (typeof first !== "string") {
            throw new Error("where() expects a column name as first argument");
        }

        if (args.length === 2) {
            this.conditions.push({
                boolean,
                node: {
                    kind: "compare",
                    column: first,
                    operator: "=",
                    value: second,
                },
            });
            return this;
        }

        if (args.length === 3 && typeof second === "string") {
            this.conditions.push({
                boolean,
                node: {
                    kind: "compare",
                    column: first,
                    operator: second,
                    value: third,
                },
            });
            return this;
        }

        throw new Error("Invalid arguments for where()");
    }

    /** @internal */
    compile(params: Params): string {
        const parts: string[] = [];

        for (const condition of this.conditions) {
            const sql = compileNode(condition.node, params);

            if (sql === "") {
                continue;
            }

            parts.push(parts.length === 0
                ? sql
                : `${condition.boolean} ${sql}`);
        }

        return parts.join(" ");
    }
}

function compileNode(node: Node, params: Params): string {
    switch (node.kind) {
        case "group": {
            const inner = node.group.compile(params);
            return inner === "" ? "" : `(${inner})`;
        }
        case "compare": {
            const column = quoteIdentifier(node.column);
            const operator = assertOperator(node.operator);

            assertDefined(node.value, node.column);

            if (node.value === null) {
                if (operator === "=") {
                    return `${column} IS NULL`;
                }

                if (operator === "<>") {
                    return `${column} IS NOT NULL`;
                }

                throw new Error(
                    `Operator "${node.operator}" cannot be used with null`,
                );
            }

            return `${column} ${operator.toUpperCase()} ${
                params.add(node.value)
            }`;
        }
        case "in": {
            const column = quoteIdentifier(node.column);

            // IN () est une erreur de syntaxe SQL : liste vide = jamais vrai.
            if (node.values.length === 0) {
                return node.negate ? "TRUE" : "FALSE";
            }

            const placeholders = node.values.map((value) => {
                if (value === undefined || value === null) {
                    throw new Error(
                        `Value list for "${node.column}" contains null or undefined`,
                    );
                }

                return params.add(value);
            });

            return `${column} ${node.negate ? "NOT IN" : "IN"} (${
                placeholders.join(", ")
            })`;
        }
        case "null":
            return `${quoteIdentifier(node.column)} IS ${
                node.negate ? "NOT NULL" : "NULL"
            }`;
        case "between": {
            assertDefined(node.low, node.column);
            assertDefined(node.high, node.column);

            return `${quoteIdentifier(node.column)} BETWEEN ${
                params.add(node.low)
            } AND ${params.add(node.high)}`;
        }
    }
}

// ----------------------------------------------------------------- select

interface JoinClause {
    readonly type: "INNER" | "LEFT" | "RIGHT";
    readonly table: string;
    readonly left: string;
    readonly operator: string;
    readonly right: string;
}

interface AggregateColumn {
    readonly fn: AggregateFunction;
    readonly column: string;
    readonly alias: string | undefined;
}

interface HavingClause {
    readonly fn: AggregateFunction;
    readonly column: string;
    readonly operator: string;
    readonly value: unknown;
}

interface OrderClause {
    readonly column: string;
    readonly direction: SortDirection;
}

function assertAggregate(fn: string): AggregateFunction {
    const normalized = fn.toLowerCase();
    const aggregate = AGGREGATE_FUNCTIONS.find(
        (candidate) => candidate === normalized,
    );

    if (aggregate === undefined) {
        throw new Error(`Unsupported aggregate function "${fn}"`);
    }

    return aggregate;
}

function compileAggregate(
    fn: AggregateFunction,
    column: string,
): string {
    if (column === "*" && fn !== "count") {
        throw new Error(`${fn}(*) is not valid, only count(*) is`);
    }

    return `${fn}(${quoteColumnOrStar(column)})`;
}

export class QueryBuilder extends ConditionGroup {
    private readonly columns: string[] = [];

    private readonly aggregates: AggregateColumn[] = [];

    private readonly joins: JoinClause[] = [];

    private readonly groups: string[] = [];

    private readonly havings: HavingClause[] = [];

    private readonly orders: OrderClause[] = [];

    private distinctRows = false;

    private limitValue: number | undefined;

    private offsetValue: number | undefined;

    private returningColumns: string[] = [];

    private allRowsConfirmed = false;

    constructor(
        private readonly executor: QueryExecutor,
        private readonly table: string,
    ) {
        super();
        // Validation immédiate : un nom de table invalide échoue à la déclaration.
        quoteWithAlias(table);
    }

    select(...columns: string[]): this {
        for (const column of columns) {
            // Validation immédiate.
            quoteWithAlias(column);
            this.columns.push(column);
        }

        return this;
    }

    distinct(): this {
        this.distinctRows = true;
        return this;
    }

    /** Ajoute un agrégat à la sélection : aggregate("count", "*", "total"). */
    aggregate(fn: AggregateFunction, column = "*", alias?: string): this {
        const checked = assertAggregate(fn);

        compileAggregate(checked, column);

        if (alias !== undefined) {
            quoteSegment(alias, alias);
        }

        this.aggregates.push({ fn: checked, column, alias });
        return this;
    }

    join(
        table: string,
        left: string,
        operator: ComparisonOperator,
        right: string,
    ): this {
        return this.addJoin("INNER", table, left, operator, right);
    }

    leftJoin(
        table: string,
        left: string,
        operator: ComparisonOperator,
        right: string,
    ): this {
        return this.addJoin("LEFT", table, left, operator, right);
    }

    rightJoin(
        table: string,
        left: string,
        operator: ComparisonOperator,
        right: string,
    ): this {
        return this.addJoin("RIGHT", table, left, operator, right);
    }

    private addJoin(
        type: JoinClause["type"],
        table: string,
        left: string,
        operator: string,
        right: string,
    ): this {
        quoteWithAlias(table);
        quoteIdentifier(left);
        quoteIdentifier(right);

        this.joins.push({
            type,
            table,
            left,
            operator: assertOperator(operator),
            right,
        });
        return this;
    }

    groupBy(...columns: string[]): this {
        for (const column of columns) {
            quoteIdentifier(column);
            this.groups.push(column);
        }

        return this;
    }

    having(
        fn: AggregateFunction,
        column: string,
        operator: ComparisonOperator,
        value: Value,
    ): this {
        const checked = assertAggregate(fn);

        compileAggregate(checked, column);
        assertDefined(value, column);

        if (value === null) {
            throw new Error("having() cannot compare to null");
        }

        this.havings.push({
            fn: checked,
            column,
            operator: assertOperator(operator),
            value,
        });
        return this;
    }

    orderBy(column: string, direction: SortDirection = "asc"): this {
        quoteIdentifier(column);

        const normalized = String(direction).toLowerCase();

        if (normalized !== "asc" && normalized !== "desc") {
            throw new Error(`Invalid sort direction "${String(direction)}"`);
        }

        this.orders.push({ column, direction: normalized });
        return this;
    }

    limit(count: number): this {
        this.limitValue = assertNonNegativeInteger(count, "limit");
        return this;
    }

    offset(count: number): this {
        this.offsetValue = assertNonNegativeInteger(count, "offset");
        return this;
    }

    /** Colonnes renvoyées par insert/update/delete (RETURNING). */
    returning(...columns: string[]): this {
        for (const column of columns) {
            quoteColumnOrStar(column);
        }

        this.returningColumns = columns;
        return this;
    }

    /** Confirme qu'un update()/delete() sans condition est voulu. */
    allRows(): this {
        this.allRowsConfirmed = true;
        return this;
    }

    // ----------------------------------------------------------- compilation

    private compileFrom(params: Params): string {
        let sql = `FROM ${quoteWithAlias(this.table)}`;

        for (const join of this.joins) {
            sql += ` ${join.type} JOIN ${quoteWithAlias(join.table)} ON ${
                quoteIdentifier(join.left)
            } ${join.operator.toUpperCase()} ${quoteIdentifier(join.right)}`;
        }

        const where = this.compile(params);

        if (where !== "") {
            sql += ` WHERE ${where}`;
        }

        return sql;
    }

    private compileTail(params: Params): string {
        let sql = "";

        if (this.groups.length > 0) {
            sql += ` GROUP BY ${this.groups.map(quoteIdentifier).join(", ")}`;
        }

        if (this.havings.length > 0) {
            sql += ` HAVING ${
                this.havings.map((clause) =>
                    `${compileAggregate(clause.fn, clause.column)} ${
                        clause.operator.toUpperCase()
                    } ${params.add(clause.value)}`
                ).join(" AND ")
            }`;
        }

        return sql;
    }

    private compileSelectList(): string {
        const parts: string[] = this.columns.map(quoteWithAlias);

        for (const aggregate of this.aggregates) {
            const expression = compileAggregate(
                aggregate.fn,
                aggregate.column,
            );

            parts.push(aggregate.alias === undefined
                ? expression
                : `${expression} AS ${quoteIdentifier(aggregate.alias)}`);
        }

        return parts.length === 0 ? "*" : parts.join(", ");
    }

    toSQL(): CompiledQuery {
        const params = new Params();
        // Les paramètres sont numérotés dans l'ordre d'apparition dans le texte.
        const select = `SELECT ${this.distinctRows ? "DISTINCT " : ""}${
            this.compileSelectList()
        }`;
        let text = `${select} ${this.compileFrom(params)}${
            this.compileTail(params)
        }`;

        if (this.orders.length > 0) {
            text += ` ORDER BY ${
                this.orders.map((order) =>
                    `${quoteIdentifier(order.column)} ${
                        order.direction.toUpperCase()
                    }`
                ).join(", ")
            }`;
        }

        if (this.limitValue !== undefined) {
            text += ` LIMIT ${params.add(this.limitValue)}`;
        }

        if (this.offsetValue !== undefined) {
            text += ` OFFSET ${params.add(this.offsetValue)}`;
        }

        return { text, values: params.values };
    }

    private compileScalar(
        fn: AggregateFunction,
        column: string,
    ): CompiledQuery {
        const params = new Params();
        const text = `SELECT ${compileAggregate(fn, column)} AS "value" ${
            this.compileFrom(params)
        }`;

        return { text, values: params.values };
    }

    private compileCount(): CompiledQuery {
        const params = new Params();

        // Avec GROUP BY ou DISTINCT, le total est le nombre de lignes du
        // résultat : on compte donc la sous-requête.
        if (this.groups.length > 0 || this.distinctRows) {
            const inner = `SELECT ${this.distinctRows ? "DISTINCT " : ""}${
                this.compileSelectList()
            } ${this.compileFrom(params)}${this.compileTail(params)}`;

            return {
                text: `SELECT count(*) AS "value" FROM (${inner}) AS "counted"`,
                values: params.values,
            };
        }

        return {
            text: `SELECT count(*) AS "value" ${this.compileFrom(params)}`,
            values: params.values,
        };
    }

    // ------------------------------------------------------------ exécution

    async get(): Promise<readonly Record<string, unknown>[]> {
        const { text, values } = this.toSQL();
        const result = await this.executor.query(text, [...values]);

        return result.rows;
    }

    async first(): Promise<Record<string, unknown> | undefined> {
        const rows = await this.limit(1).get();

        return rows[0];
    }

    async exists(): Promise<boolean> {
        const params = new Params();
        const text = `SELECT EXISTS (SELECT 1 ${
            this.compileFrom(params)
        }) AS "value"`;
        const result = await this.executor.query(text, params.values);

        return result.rows[0]?.["value"] === true;
    }

    async count(column = "*"): Promise<number> {
        const query = column === "*"
            ? this.compileCount()
            : this.compileScalar("count", column);
        const result = await this.executor.query(
            query.text,
            [...query.values],
        );

        return Number(result.rows[0]?.["value"] ?? 0);
    }

    async sum(column: string): Promise<number | null> {
        return this.numericScalar("sum", column);
    }

    async avg(column: string): Promise<number | null> {
        return this.numericScalar("avg", column);
    }

    /** Renvoie la valeur telle que PostgreSQL la donne (nombre, date, texte…). */
    async min(column: string): Promise<unknown> {
        return this.rawScalar("min", column);
    }

    async max(column: string): Promise<unknown> {
        return this.rawScalar("max", column);
    }

    private async rawScalar(
        fn: AggregateFunction,
        column: string,
    ): Promise<unknown> {
        const query = this.compileScalar(fn, column);
        const result = await this.executor.query(
            query.text,
            [...query.values],
        );

        return result.rows[0]?.["value"] ?? null;
    }

    private async numericScalar(
        fn: AggregateFunction,
        column: string,
    ): Promise<number | null> {
        const value = await this.rawScalar(fn, column);

        // PostgreSQL renvoie sum/avg (numeric, bigint) sous forme de chaîne.
        return value === null ? null : Number(value);
    }

    async paginate(
        page: number,
        perPage: number,
        maxPerPage = 100,
    ): Promise<Page<Record<string, unknown>>> {
        assertPositiveInteger(page, "page");
        assertPositiveInteger(perPage, "perPage");

        if (perPage > maxPerPage) {
            throw new Error(`perPage must be at most ${String(maxPerPage)}`);
        }

        const total = await this.count();
        const data = await this.limit(perPage)
            .offset((page - 1) * perPage)
            .get();

        return {
            data,
            meta: {
                page,
                perPage,
                total,
                totalPages: Math.ceil(total / perPage),
            },
        };
    }

    private compileReturning(): string {
        return this.returningColumns.length === 0
            ? ""
            : ` RETURNING ${this.returningColumns.map(quoteColumnOrStar).join(", ")}`;
    }

    private async run(query: CompiledQuery): Promise<MutationResult> {
        const result = await this.executor.query(
            query.text,
            [...query.values],
        );

        return {
            rows: result.rows,
            rowCount: result.rowCount ?? result.rows.length,
        };
    }

    async insert(
        values: Readonly<Record<string, Value>>
            | readonly Readonly<Record<string, Value>>[],
    ): Promise<MutationResult> {
        const rows: readonly Readonly<Record<string, Value>>[] =
            Array.isArray(values) ? values : [values];
        const first = rows[0];

        if (first === undefined) {
            throw new Error("insert() requires at least one row");
        }

        const keys = Object.keys(first);

        if (keys.length === 0) {
            throw new Error("insert() requires at least one column");
        }

        const params = new Params();
        const tuples = rows.map((row) => {
            const rowKeys = Object.keys(row);

            if (
                rowKeys.length !== keys.length
                || !keys.every((key) => Object.hasOwn(row, key))
            ) {
                throw new Error(
                    "insert() rows must all have the same columns",
                );
            }

            return `(${
                keys.map((key) => {
                    const value = row[key];

                    assertDefined(value, key);
                    return params.add(value);
                }).join(", ")
            })`;
        });

        const text = `INSERT INTO ${quoteIdentifier(this.table)} (${
            keys.map(quoteIdentifier).join(", ")
        }) VALUES ${tuples.join(", ")}${this.compileReturning()}`;

        return this.run({ text, values: params.values });
    }

    async update(
        values: Readonly<Record<string, Value>>,
    ): Promise<MutationResult> {
        const entries = Object.entries(values);

        if (entries.length === 0) {
            throw new Error("update() requires at least one column");
        }

        this.assertHasCondition("update");

        const params = new Params();
        const assignments = entries.map(([key, value]) => {
            assertDefined(value, key);
            return `${quoteIdentifier(key)} = ${params.add(value)}`;
        });
        const where = this.compile(params);
        const text = `UPDATE ${quoteIdentifier(this.table)} SET ${
            assignments.join(", ")
        }${where === "" ? "" : ` WHERE ${where}`}${this.compileReturning()}`;

        return this.run({ text, values: params.values });
    }

    async delete(): Promise<MutationResult> {
        this.assertHasCondition("delete");

        const params = new Params();
        const where = this.compile(params);
        const text = `DELETE FROM ${quoteIdentifier(this.table)}${
            where === "" ? "" : ` WHERE ${where}`
        }${this.compileReturning()}`;

        return this.run({ text, values: params.values });
    }

    private assertHasCondition(operation: string): void {
        if (this.joins.length > 0) {
            throw new Error(`${operation}() does not support joins`);
        }

        if (this.conditions.length === 0 && !this.allRowsConfirmed) {
            throw new Error(
                `${operation}() without a condition would affect every row; `
                + "add a where() or call allRows() to confirm",
            );
        }
    }
}
