/**
 * Validation de la section http (cors, security, rateLimit, compression).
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
    }

    const compression = section(config, "compression", "http.compression");

    if (compression !== undefined) {
        integer(compression["threshold"], "http.compression.threshold", 0);
    }

    const security = section(config, "security", "http.security");

    if (security !== undefined) {
        integer(security["hstsMaxAgeSeconds"], "http.security.hstsMaxAgeSeconds", 0);
    }

    const cors = section(config, "cors", "http.cors");

    if (cors !== undefined) {
        for (const key of [
            "origins",
            "methods",
            "allowedHeaders",
            "exposedHeaders",
        ]) {
            stringList(cors[key], `http.cors.${key}`);
        }

        const origins = cors["origins"] as readonly string[];

        for (const origin of origins) {
            if (origin !== "*" && !isOrigin(origin)) {
                throw new TypeError(
                    `http.cors.origins contains an invalid origin: "${origin}"`,
                );
            }
        }

        if (typeof cors["credentials"] !== "boolean") {
            throw new TypeError("http.cors.credentials must be a boolean");
        }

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

    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new TypeError(`${name} must be an object`);
    }

    return value as Record<string, unknown>;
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

function stringList(value: unknown, name: string): void {
    if (
        !Array.isArray(value)
        || !value.every((item) => typeof item === "string" && item !== "")
    ) {
        throw new TypeError(`${name} must be an array of non-empty strings`);
    }
}

/** Une origine est un schéma + hôte (+ port), sans chemin ni "/" final. */
function isOrigin(value: string): boolean {
    try {
        return new URL(value).origin === value;
    } catch {
        return false;
    }
}
