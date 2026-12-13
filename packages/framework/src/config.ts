import { validateHttpSections } from "./http/validate.js";
import {
    validateAuthConfig,
    validateDatabaseConfig,
    validateUploadsConfig,
} from "./config-sections.js";
import type { FrameworkConfig } from "./types.js";

function isRecord(
    value: unknown,
): value is Record<string, unknown> {
    return typeof value === "object"
        && value !== null
        && !Array.isArray(value);
}

/**
 * Vérifie la configuration du framework.
 */
export function validateFrameworkConfig(
    config: unknown,
): asserts config is FrameworkConfig {
    if (!isRecord(config)) {
        throw new TypeError(
            "config must be an object",
        );
    }

    const server = config["server"];

    if (!isRecord(server)) {
        throw new TypeError(
            "server must be an object",
        );
    }

    const host = server["host"];

    if (typeof host !== "string" || host.trim().length === 0) {
        throw new TypeError(
            "server.host must be a non-empty string",
        );
    }

    const port = server["port"];

    if (
        typeof port !== "number"
        || !Number.isInteger(port)
        || port < 0
        || port > 65535
    ) {
        throw new TypeError(
            "server.port must be an integer between 0 and 65535",
        );
    }

    const shutdownTimeoutMs = server["shutdownTimeoutMs"];

    if (
        typeof shutdownTimeoutMs !== "number"
        || !Number.isInteger(shutdownTimeoutMs)
        || shutdownTimeoutMs <= 0
    ) {
        throw new TypeError(
            "server.shutdownTimeoutMs must be a positive integer",
        );
    }

    const trustProxy = server["trustProxy"];

    if (typeof trustProxy !== "boolean") {
        throw new TypeError(
            "server.trustProxy must be a boolean",
        );
    }

    const routing = config["routing"];

    if (!isRecord(routing)) {
        throw new TypeError(
            "routing must be an object",
        );
    }

    const defaultVersion = routing["defaultVersion"];

    if (
        typeof defaultVersion !== "string"
        || !/^v\d+$/.test(defaultVersion)
    ) {
        throw new TypeError(
            "routing.defaultVersion must match the format v followed by an integer",
        );
    }

    validateHttpSections(config);

    if (config["database"] !== undefined) {
        validateDatabaseConfig(config["database"]);
    }

    if (config["auth"] !== undefined) {
        validateAuthConfig(config["auth"]);
    }

    if (config["uploads"] !== undefined) {
        validateUploadsConfig(config["uploads"]);
    }
}
