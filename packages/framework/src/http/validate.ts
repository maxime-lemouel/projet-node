import { validateHeaderName, validateHeaderValue } from "node:http";

/**
 * Validation de la section http (cors, security, rateLimit,
 * compression, logger).
 * Une section absente est acceptée (fonctionnalité désactivée).
 */
export function validateHttpSections(
    root: Readonly<Record<string, unknown>>,
): void {
    const config = section(root, "http", "http");

    if (config === undefined) {
        return;
    }

    const rateLimit = section(config, "rateLimit", "http.rateLimit");

    if (rateLimit !== undefined) {
        integer(rateLimit["limit"], "http.rateLimit.limit", 1);
        integer(rateLimit["windowMs"], "http.rateLimit.windowMs", 1);

        // Au-delà, setTimeout expire immédiatement.
        const windowMs = rateLimit["windowMs"];

        if (typeof windowMs === "number" && windowMs > 2_147_483_647) {
            throw new TypeError("http.rateLimit.windowMs is too large");
        }
    }

    const compression = section(config, "compression", "http.compression");

    if (compression !== undefined) {
        integer(compression["threshold"], "http.compression.threshold", 0);
    }

    const security = section(config, "security", "http.security");

    if (security !== undefined) {
        headerMap(security["headers"], "http.security.headers");
    }

    const logger = section(config, "logger", "http.logger");

    if (logger !== undefined) {
        boolean(logger["enabled"], "http.logger.enabled");

        if (logger["format"] !== "json" && logger["format"] !== "text") {
            throw new TypeError("http.logger.format must be \"json\" or \"text\"");
        }
    }

    const cors = section(config, "cors", "http.cors");

    if (cors !== undefined) {
        boolean(cors["enabled"], "http.cors.enabled");

        const origins = stringList(
            cors["origins"],
            "http.cors.origins",
        );

        for (const key of [
            "methods",
            "allowedHeaders",
            "exposedHeaders",
        ]) {
            stringList(cors[key], `http.cors.${key}`);
        }

        for (const origin of origins) {
            if (origin !== "*" && !isOrigin(origin)) {
                throw new TypeError(
                    `http.cors.origins contains an invalid origin: "${origin}"`,
                );
            }
        }

        boolean(cors["credentials"], "http.cors.credentials");

        if (cors["credentials"] && origins.includes("*")) {
            throw new TypeError(
                "http.cors.credentials cannot be true when cors.origins contains \"*\"",
            );
        }

        integer(cors["maxAgeSeconds"], "http.cors.maxAgeSeconds", 0);
    }
}

function section(
    config: Readonly<Record<string, unknown>>,
    key: string,
    name: string,
): Record<string, unknown> | undefined {
    const value = config[key];

    if (value === undefined) {
        return undefined;
    }

    if (!isRecord(value)) {
        throw new TypeError(`${name} must be an object`);
    }

    return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object"
        && value !== null
        && !Array.isArray(value);
}

function integer(value: unknown, name: string, minimum: number): void {
    if (
        typeof value !== "number"
        || !Number.isInteger(value)
        || value < minimum
    ) {
        throw new TypeError(
            `${name} must be an integer greater than or equal to ${minimum}`,
        );
    }
}

function boolean(value: unknown, name: string): void {
    if (typeof value !== "boolean") {
        throw new TypeError(`${name} must be a boolean`);
    }
}

/** Un en-tête invalide ferait échouer chaque réponse : on le refuse ici. */
function headerMap(value: unknown, name: string): void {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new TypeError(`${name} must be an object`);
    }

    for (const [header, content] of Object.entries(value)) {
        try {
            validateHeaderName(header);

            if (typeof content !== "string") {
                throw new TypeError("not a string");
            }

            validateHeaderValue(header, content);
        } catch {
            throw new TypeError(`${name} contains an invalid header: "${header}"`);
        }
    }
}

function stringList(value: unknown, name: string): readonly string[] {
    if (
        !Array.isArray(value)
        || !value.every((item) => typeof item === "string" && item !== "")
    ) {
        throw new TypeError(`${name} must be an array of non-empty strings`);
    }

    return value;
}

/** Une origine est un schéma + hôte (+ port), sans chemin ni "/" final. */
function isOrigin(value: string): boolean {
    try {
        return new URL(value).origin === value;
    } catch {
        return false;
    }
}
