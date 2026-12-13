import { Buffer } from "node:buffer";

import type {
    Controller,
    ControllerResponse,
    ErrorBody,
    FrameworkResponse,
    RequestContext,
} from "./types.js";

/**
 * Une erreur de validation sur un champ précis.
 * `field` est un chemin : "user.address.zip", "tags[2]", "" pour la racine.
 */
export interface ValidationIssue {
    readonly field: string;
    readonly code: string;
    readonly message: string;
}

export type ValidationResult<T> =
    | { readonly success: true; readonly data: T }
    | { readonly success: false; readonly issues: readonly ValidationIssue[] };

const INVALID: unique symbol = Symbol("invalid");

type Invalid = typeof INVALID;

interface ParseState {
    readonly issues: ValidationIssue[];
}

function joinPath(parent: string, key: string): string {
    return parent === "" ? key : `${parent}.${key}`;
}

function describe(value: unknown): string {
    if (value === null) {
        return "null";
    }

    if (Array.isArray(value)) {
        return "array";
    }

    return typeof value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }

    const prototype: unknown = Object.getPrototypeOf(value);

    return prototype === Object.prototype || prototype === null;
}

/**
 * Schéma de base. Chaque schéma sait valider une valeur et renvoyer
 * la valeur nettoyée ; les erreurs sont accumulées, pas lancées.
 */
export abstract class Schema<T> {
    /** @internal */
    abstract parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): T | Invalid;

    /** @internal */
    parse(value: unknown, path: string, state: ParseState): T | Invalid {
        return this.parseValue(value, path, state);
    }

    /** Le champ peut être absent (la clé est alors omise du résultat). */
    optional(): Schema<T | undefined> {
        return new OptionalSchema(this);
    }

    /** Le champ peut valoir `null`. */
    nullable(): Schema<T | null> {
        return new NullableSchema(this);
    }

    /**
     * Valeur utilisée quand le champ est absent.
     * Une fonction permet de produire une valeur neuve à chaque fois
     * (objets, tableaux).
     */
    default(value: T | (() => T)): Schema<T> {
        return new DefaultSchema(this, value);
    }

    /** Règle personnalisée appliquée après les règles du type. */
    refine(
        check: (value: T) => boolean,
        message: string,
        code = "invalid",
    ): Schema<T> {
        return new RefineSchema(this, check, message, code);
    }

    /** Valide `input` et renvoie soit les données nettoyées, soit les erreurs. */
    validate(input: unknown): ValidationResult<T> {
        const state: ParseState = { issues: [] };
        const value = this.parse(input, "", state);

        if (value === INVALID || state.issues.length > 0) {
            return { success: false, issues: state.issues };
        }

        return { success: true, data: value };
    }
}

export type Infer<S> = S extends Schema<infer T> ? T : never;

class OptionalSchema<T> extends Schema<T | undefined> {
    constructor(private readonly inner: Schema<T>) {
        super();
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): T | undefined | Invalid {
        if (value === undefined) {
            return undefined;
        }

        return this.inner.parse(value, path, state);
    }
}

class NullableSchema<T> extends Schema<T | null> {
    constructor(private readonly inner: Schema<T>) {
        super();
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): T | null | Invalid {
        if (value === null) {
            return null;
        }

        return this.inner.parse(value, path, state);
    }
}

class DefaultSchema<T> extends Schema<T> {
    constructor(
        private readonly inner: Schema<T>,
        private readonly fallback: T | (() => T),
    ) {
        super();
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): T | Invalid {
        if (value === undefined) {
            return typeof this.fallback === "function"
                ? Reflect.apply(this.fallback, undefined, [])
                : this.fallback;
        }

        return this.inner.parse(value, path, state);
    }
}

class RefineSchema<T> extends Schema<T> {
    constructor(
        private readonly inner: Schema<T>,
        private readonly check: (value: T) => boolean,
        private readonly message: string,
        private readonly code: string,
    ) {
        super();
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): T | Invalid {
        const result = this.inner.parse(value, path, state);

        if (result === INVALID) {
            return INVALID;
        }

        if (!this.check(result)) {
            state.issues.push({
                field: path,
                code: this.code,
                message: this.message,
            });
            return INVALID;
        }

        return result;
    }
}

/** Ajoute l'erreur "required" quand une valeur obligatoire manque. */
function reportMissing(path: string, state: ParseState): Invalid {
    state.issues.push({
        field: path,
        code: "required",
        message: "is required",
    });
    return INVALID;
}

function reportType(
    path: string,
    expected: string,
    value: unknown,
    state: ParseState,
): Invalid {
    state.issues.push({
        field: path,
        code: "type",
        message: `must be ${expected}, received ${describe(value)}`,
    });
    return INVALID;
}

// ---------------------------------------------------------------- string

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type StringRule = (
    value: string,
) => { readonly code: string; readonly message: string } | undefined;

export class StringSchema extends Schema<string> {
    private readonly rules: readonly StringRule[];

    private readonly shouldTrim: boolean;

    constructor(rules: readonly StringRule[] = [], shouldTrim = false) {
        super();
        this.rules = rules;
        this.shouldTrim = shouldTrim;
    }

    private with(rule: StringRule): StringSchema {
        return new StringSchema([...this.rules, rule], this.shouldTrim);
    }

    /** Retire les espaces autour avant de valider (les règles voient la valeur nettoyée). */
    trim(): StringSchema {
        return new StringSchema(this.rules, true);
    }

    min(length: number): StringSchema {
        return this.with((value) => value.length < length
            ? {
                code: "min_length",
                message: `must contain at least ${String(length)} characters`,
            }
            : undefined);
    }

    max(length: number): StringSchema {
        return this.with((value) => value.length > length
            ? {
                code: "max_length",
                message: `must contain at most ${String(length)} characters`,
            }
            : undefined);
    }

    /** Interdit la chaîne vide. */
    nonEmpty(): StringSchema {
        return this.with((value) => value.length === 0
            ? { code: "min_length", message: "must not be empty" }
            : undefined);
    }

    pattern(
        regex: RegExp,
        message = "has an invalid format",
    ): StringSchema {
        // Un RegExp avec le drapeau g/y garde un état entre deux appels.
        const stateless = new RegExp(
            regex.source,
            regex.flags.replace(/[gy]/g, ""),
        );

        return this.with((value) => stateless.test(value)
            ? undefined
            : { code: "pattern", message });
    }

    email(): StringSchema {
        return this.with((value) => EMAIL_PATTERN.test(value)
            ? undefined
            : { code: "email", message: "must be a valid email address" });
    }

    uuid(): StringSchema {
        return this.with((value) => UUID_PATTERN.test(value)
            ? undefined
            : { code: "uuid", message: "must be a valid UUID" });
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): string | Invalid {
        if (value === undefined) {
            return reportMissing(path, state);
        }

        if (typeof value !== "string") {
            return reportType(path, "a string", value, state);
        }

        const text = this.shouldTrim ? value.trim() : value;
        let valid = true;

        for (const rule of this.rules) {
            const failure = rule(text);

            if (failure !== undefined) {
                state.issues.push({ field: path, ...failure });
                valid = false;
            }
        }

        return valid ? text : INVALID;
    }
}

// ---------------------------------------------------------------- number

interface NumberOptions {
    readonly integer: boolean;
    readonly coerce: boolean;
    readonly min: number | undefined;
    readonly max: number | undefined;
}

export class NumberSchema extends Schema<number> {
    constructor(
        private readonly options: NumberOptions = {
            integer: false,
            coerce: false,
            min: undefined,
            max: undefined,
        },
    ) {
        super();
    }

    private with(changes: Partial<NumberOptions>): NumberSchema {
        return new NumberSchema({ ...this.options, ...changes });
    }

    int(): NumberSchema {
        return this.with({ integer: true });
    }

    min(value: number): NumberSchema {
        return this.with({ min: value });
    }

    max(value: number): NumberSchema {
        return this.with({ max: value });
    }

    positive(): NumberSchema {
        return this.with({ min: Number.MIN_VALUE });
    }

    /** Accepte aussi une chaîne numérique ("42"), utile pour les query strings. */
    coerce(): NumberSchema {
        return this.with({ coerce: true });
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): number | Invalid {
        if (value === undefined) {
            return reportMissing(path, state);
        }

        let candidate = value;

        if (
            this.options.coerce
            && typeof value === "string"
            && value.trim() !== ""
        ) {
            candidate = Number(value);
        }

        if (typeof candidate !== "number" || !Number.isFinite(candidate)) {
            return reportType(path, "a finite number", value, state);
        }

        let valid = true;

        if (this.options.integer && !Number.isInteger(candidate)) {
            state.issues.push({
                field: path,
                code: "integer",
                message: "must be an integer",
            });
            valid = false;
        }

        if (this.options.min !== undefined && candidate < this.options.min) {
            state.issues.push({
                field: path,
                code: "min",
                message: this.options.min === Number.MIN_VALUE
                    ? "must be greater than 0"
                    : `must be at least ${String(this.options.min)}`,
            });
            valid = false;
        }

        if (this.options.max !== undefined && candidate > this.options.max) {
            state.issues.push({
                field: path,
                code: "max",
                message: `must be at most ${String(this.options.max)}`,
            });
            valid = false;
        }

        return valid ? candidate : INVALID;
    }
}

// --------------------------------------------------------------- boolean

export class BooleanSchema extends Schema<boolean> {
    constructor(private readonly shouldCoerce = false) {
        super();
    }

    /** Accepte "true"/"false"/"1"/"0" (query strings, formulaires). */
    coerce(): BooleanSchema {
        return new BooleanSchema(true);
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): boolean | Invalid {
        if (value === undefined) {
            return reportMissing(path, state);
        }

        if (typeof value === "boolean") {
            return value;
        }

        if (this.shouldCoerce && typeof value === "string") {
            if (value === "true" || value === "1") {
                return true;
            }

            if (value === "false" || value === "0") {
                return false;
            }
        }

        return reportType(path, "a boolean", value, state);
    }
}

// ------------------------------------------------------------------ list

/** Liste fermée de valeurs autorisées (énumération). */
export class ListSchema<const V extends string | number>
    extends Schema<V> {
    constructor(private readonly allowed: readonly V[]) {
        super();
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): V | Invalid {
        if (value === undefined) {
            return reportMissing(path, state);
        }

        const match = this.allowed.find((candidate) => candidate === value);

        if (match === undefined) {
            state.issues.push({
                field: path,
                code: "one_of",
                message: `must be one of: ${this.allowed.map(String).join(", ")}`,
            });
            return INVALID;
        }

        return match;
    }
}

// ----------------------------------------------------------------- array

export class ArraySchema<T> extends Schema<T[]> {
    constructor(
        private readonly item: Schema<T>,
        private readonly minItems: number | undefined = undefined,
        private readonly maxItems: number | undefined = undefined,
    ) {
        super();
    }

    min(count: number): ArraySchema<T> {
        return new ArraySchema(this.item, count, this.maxItems);
    }

    max(count: number): ArraySchema<T> {
        return new ArraySchema(this.item, this.minItems, count);
    }

    nonEmpty(): ArraySchema<T> {
        return this.min(1);
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): T[] | Invalid {
        if (value === undefined) {
            return reportMissing(path, state);
        }

        if (!Array.isArray(value)) {
            return reportType(path, "an array", value, state);
        }

        let valid = true;

        // Les bornes sont vérifiées avant de parcourir les éléments :
        // un tableau géant est refusé sans être analysé.
        if (this.maxItems !== undefined && value.length > this.maxItems) {
            state.issues.push({
                field: path,
                code: "max_items",
                message: `must contain at most ${String(this.maxItems)} items`,
            });
            return INVALID;
        }

        if (this.minItems !== undefined && value.length < this.minItems) {
            state.issues.push({
                field: path,
                code: "min_items",
                message: `must contain at least ${String(this.minItems)} items`,
            });
            valid = false;
        }

        const result: T[] = [];

        for (let index = 0; index < value.length; index += 1) {
            const parsed = this.item.parse(
                value[index],
                `${path}[${String(index)}]`,
                state,
            );

            if (parsed === INVALID) {
                valid = false;
            } else {
                result.push(parsed);
            }
        }

        return valid ? result : INVALID;
    }
}

// ---------------------------------------------------------------- object

type Shape = Readonly<Record<string, Schema<unknown>>>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type OptionalKeys<S extends Shape> = {
    [K in keyof S]: undefined extends Infer<S[K]> ? K : never;
}[keyof S];

type RequiredKeys<S extends Shape> = Exclude<keyof S, OptionalKeys<S>>;

export type ObjectOutput<S extends Shape> = Simplify<
    { [K in RequiredKeys<S>]: Infer<S[K]> }
    & { [K in OptionalKeys<S>]?: Exclude<Infer<S[K]>, undefined> }
>;

function isObjectOutput<S extends Shape>(
    value: Record<string, unknown>,
    shape: S,
): value is ObjectOutput<S> {
    return Object.keys(value).every((key) => Object.hasOwn(shape, key));
}

export class ObjectSchema<S extends Shape> extends Schema<ObjectOutput<S>> {
    constructor(
        private readonly shape: S,
        private readonly rejectUnknown = false,
    ) {
        super();
    }

    /** Refuse les clés non déclarées au lieu de les supprimer. */
    strict(): ObjectSchema<S> {
        return new ObjectSchema(this.shape, true);
    }

    override parseValue(
        value: unknown,
        path: string,
        state: ParseState,
    ): ObjectOutput<S> | Invalid {
        if (value === undefined) {
            return reportMissing(path, state);
        }

        if (!isPlainObject(value)) {
            return reportType(path, "an object", value, state);
        }

        const result: Record<string, unknown> = {};
        let valid = true;

        for (const [key, schema] of Object.entries(this.shape)) {
            // hasOwn : on ne lit jamais une propriété héritée du prototype.
            const input: unknown = Object.hasOwn(value, key)
                ? value[key]
                : undefined;
            const parsed = schema.parse(input, joinPath(path, key), state);

            if (parsed === INVALID) {
                valid = false;
            } else if (parsed !== undefined) {
                result[key] = parsed;
            }
        }

        if (this.rejectUnknown) {
            for (const key of Object.keys(value)) {
                if (!Object.hasOwn(this.shape, key)) {
                    state.issues.push({
                        field: joinPath(path, key),
                        code: "unknown_key",
                        message: "is not allowed",
                    });
                    valid = false;
                }
            }
        }

        if (!valid) {
            return INVALID;
        }

        if (!isObjectOutput(result, this.shape)) {
            throw new Error("Validated object did not match its schema");
        }

        return result;
    }
}

// ----------------------------------------------------------------- façade

export const v = {
    string: (): StringSchema => new StringSchema(),
    number: (): NumberSchema => new NumberSchema(),
    boolean: (): BooleanSchema => new BooleanSchema(),
    list: <const V extends string | number>(
        allowed: readonly V[],
    ): ListSchema<V> => new ListSchema(allowed),
    array: <T>(item: Schema<T>): ArraySchema<T> => new ArraySchema(item),
    object: <S extends Shape>(shape: S): ObjectSchema<S> =>
        new ObjectSchema(shape),
};

// --------------------------------------------------------- réponse HTTP 422

export const VALIDATION_ERROR_CODE = "VALIDATION_ERROR";

/** Corps d'erreur commun (ErrorBody) avec le détail champ par champ. */
export function validationErrorBody(
    issues: readonly ValidationIssue[],
): ErrorBody {
    return {
        error: {
            code: VALIDATION_ERROR_CODE,
            message: "Validation failed",
            details: issues,
        },
    };
}

/** Réponse 422 prête à être renvoyée depuis un middleware. */
export function validationErrorResponse(
    issues: readonly ValidationIssue[],
): FrameworkResponse {
    const bytes = Buffer.from(
        JSON.stringify(validationErrorBody(issues)),
        "utf8",
    );

    return {
        status: 422,
        headers: {
            "content-type": "application/json; charset=utf-8",
            "content-length": String(bytes.byteLength),
        },
        body: bytes,
    };
}

/** Même erreur sous forme de réponse de contrôleur (le sérialiseur JSON la mettra en forme). */
export function validationErrorControllerResponse(
    issues: readonly ValidationIssue[],
): ControllerResponse {
    return {
        format: "json",
        status: 422,
        data: validationErrorBody(issues),
    };
}

// ------------------------------------------------------- lecture du corps

export const DEFAULT_MAX_JSON_BODY_BYTES = 1024 * 1024;

type BodyReadResult =
    | { readonly type: "ok"; readonly value: unknown }
    | { readonly type: "too_large" }
    | { readonly type: "invalid" };

async function readJsonBody(
    body: AsyncIterable<Uint8Array>,
    maxBytes: number,
): Promise<BodyReadResult> {
    const chunks: Uint8Array[] = [];
    let total = 0;

    for await (const chunk of body) {
        total += chunk.byteLength;

        if (total > maxBytes) {
            return { type: "too_large" };
        }

        chunks.push(chunk);
    }

    try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(
            Buffer.concat(chunks),
        );

        const value: unknown = JSON.parse(text);
        return { type: "ok", value };
    } catch {
        return { type: "invalid" };
    }
}

function errorControllerResponse(
    status: number,
    code: string,
    message: string,
): ControllerResponse {
    const body: ErrorBody = { error: { code, message, details: [] } };

    return { format: "json", status, data: body };
}

export interface ValidatedBodyOptions {
    readonly maxBytes?: number;
}

/**
 * Enveloppe un contrôleur : lit le corps JSON, le valide avec `schema`,
 * répond 400 si le JSON est illisible, 413 s'il est trop gros, 422 avec
 * le détail des champs si la validation échoue, sinon appelle `handler`
 * avec les données nettoyées.
 */
export function withValidatedBody<T>(
    schema: Schema<T>,
    handler: (
        context: RequestContext,
        data: T,
    ) => Promise<ControllerResponse>,
    options: ValidatedBodyOptions = {},
): Controller {
    const maxBytes = options.maxBytes ?? DEFAULT_MAX_JSON_BODY_BYTES;

    return async (context) => {
        const body = await readJsonBody(context.body, maxBytes);

        if (body.type === "too_large") {
            return errorControllerResponse(
                413,
                "PAYLOAD_TOO_LARGE",
                "Request body is too large",
            );
        }

        if (body.type === "invalid") {
            return errorControllerResponse(
                400,
                "BAD_REQUEST",
                "Request body must be valid JSON",
            );
        }

        const result = schema.validate(body.value);

        if (!result.success) {
            return validationErrorControllerResponse(result.issues);
        }

        return handler(context, result.data);
    };
}

/**
 * Valide la query string d'une requête (valeurs toujours textuelles :
 * utiliser `.coerce()` pour les nombres et booléens).
 * Une clé répétée (?a=1&a=2) donne un tableau.
 */
export function validateQuery<T>(
    schema: Schema<T>,
    query: URLSearchParams,
): ValidationResult<T> {
    const entries = Array.from(new Set(query.keys()), (key) => {
        const values = query.getAll(key);

        return [key, values.length === 1 ? values.join("") : values];
    });

    return schema.validate(Object.fromEntries(entries));
}
