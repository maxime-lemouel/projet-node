import type {
    AuthConfig,
    DatabaseConfig,
    UploadConfig,
} from "./types.js";

/**
 * Validateurs des sections de configuration "database", "auth" et "uploads".
 * Même convention que validateFrameworkConfig : TypeError dont le message
 * nomme la valeur fautive ("database.port must be …").
 */

export const MIN_JWT_SECRET_LENGTH = 32;
export const MIN_BCRYPT_COST = 4;
export const MAX_BCRYPT_COST = 31;

/**
 * Extensions refusées pour les fichiers stockés : servies depuis la même
 * origine que l'API, elles permettraient d'exécuter du script (XSS stocké).
 */
export const FORBIDDEN_UPLOAD_EXTENSIONS: ReadonlySet<string> = new Set([
    ".html",
    ".htm",
    ".xhtml",
    ".svg",
    ".js",
    ".mjs",
]);

const MIME_TYPE_PATTERN =
    /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const EXTENSION_PATTERN = /^\.[a-z0-9]{1,10}$/;

function isRecord(
    value: unknown,
): value is Record<string, unknown> {
    return typeof value === "object"
        && value !== null
        && !Array.isArray(value);
}

function requireRecord(
    value: unknown,
    name: string,
): Record<string, unknown> {
    if (!isRecord(value)) {
        throw new TypeError(`${name} must be an object`);
    }

    return value;
}

function requireNonEmptyString(value: unknown, name: string): string {
    if (typeof value !== "string" || value.trim().length === 0) {
        throw new TypeError(`${name} must be a non-empty string`);
    }

    return value;
}

function requireIntegerInRange(
    value: unknown,
    name: string,
    min: number,
    max: number,
): number {
    if (
        typeof value !== "number"
        || !Number.isInteger(value)
        || value < min
        || value > max
    ) {
        throw new TypeError(
            `${name} must be an integer between ${String(min)} and ${String(max)}`,
        );
    }

    return value;
}

function requirePositiveInteger(value: unknown, name: string): number {
    if (
        typeof value !== "number"
        || !Number.isSafeInteger(value)
        || value <= 0
    ) {
        throw new TypeError(`${name} must be a positive integer`);
    }

    return value;
}

export function validateDatabaseConfig(
    config: unknown,
    name = "database",
): asserts config is DatabaseConfig {
    const section = requireRecord(config, name);

    requireNonEmptyString(section["host"], `${name}.host`);
    requireIntegerInRange(section["port"], `${name}.port`, 1, 65535);
    requireNonEmptyString(section["database"], `${name}.database`);
    requireNonEmptyString(section["user"], `${name}.user`);
    requireNonEmptyString(section["password"], `${name}.password`);
    requireIntegerInRange(
        section["maxConnections"],
        `${name}.maxConnections`,
        1,
        1000,
    );
    requirePositiveInteger(
        section["idleTimeoutMs"],
        `${name}.idleTimeoutMs`,
    );
    requirePositiveInteger(
        section["connectionTimeoutMs"],
        `${name}.connectionTimeoutMs`,
    );
}

export function validateAuthConfig(
    config: unknown,
    name = "auth",
): asserts config is AuthConfig {
    const section = requireRecord(config, name);
    const jwt = requireRecord(section["jwt"], `${name}.jwt`);
    const secret = jwt["secret"];

    if (
        typeof secret !== "string"
        || secret.length < MIN_JWT_SECRET_LENGTH
    ) {
        throw new TypeError(
            `${name}.jwt.secret must be a string of at least ${
                String(MIN_JWT_SECRET_LENGTH)
            } characters`,
        );
    }

    requirePositiveInteger(
        jwt["expiresInSeconds"],
        `${name}.jwt.expiresInSeconds`,
    );

    if (jwt["issuer"] !== undefined) {
        requireNonEmptyString(jwt["issuer"], `${name}.jwt.issuer`);
    }

    const bcrypt = requireRecord(section["bcrypt"], `${name}.bcrypt`);

    requireIntegerInRange(
        bcrypt["cost"],
        `${name}.bcrypt.cost`,
        MIN_BCRYPT_COST,
        MAX_BCRYPT_COST,
    );
}

export function validateUploadsConfig(
    config: unknown,
    name = "uploads",
): asserts config is UploadConfig {
    const section = requireRecord(config, name);

    requireNonEmptyString(section["directory"], `${name}.directory`);
    requirePositiveInteger(
        section["maxFileSizeBytes"],
        `${name}.maxFileSizeBytes`,
    );

    const allowedTypes = requireRecord(
        section["allowedTypes"],
        `${name}.allowedTypes`,
    );
    const entries = Object.entries(allowedTypes);

    if (entries.length === 0) {
        throw new TypeError(
            `${name}.allowedTypes must declare at least one type`,
        );
    }

    for (const [mimeType, extension] of entries) {
        if (!MIME_TYPE_PATTERN.test(mimeType)) {
            throw new TypeError(
                `${name}.allowedTypes key "${mimeType}" must be a lowercase MIME type such as image/png`,
            );
        }

        if (typeof extension !== "string" || !EXTENSION_PATTERN.test(extension)) {
            throw new TypeError(
                `${name}.allowedTypes["${mimeType}"] must be a lowercase extension starting with a dot, such as .png`,
            );
        }

        if (FORBIDDEN_UPLOAD_EXTENSIONS.has(extension)) {
            throw new TypeError(
                `${name}.allowedTypes["${mimeType}"] uses "${extension}", which can run scripts when served and is not allowed`,
            );
        }
    }
}
