import { Buffer } from "node:buffer";

import type { ErrorBody, FrameworkResponse } from "./types.js";

/**
 * Réponse d'erreur au format commun { error: { code, message, details } }.
 * Utilisée par les middlewares d'authentification et le service de fichiers.
 */
export function errorResponse(
    status: number,
    code: string,
    message: string,
    headers: Readonly<Record<string, string>> = {},
): FrameworkResponse {
    const body: ErrorBody = {
        error: { code, message, details: [] },
    };
    const bytes = Buffer.from(JSON.stringify(body), "utf8");

    return {
        status,
        headers: {
            "content-type": "application/json; charset=utf-8",
            "content-length": String(bytes.byteLength),
            ...headers,
        },
        body: bytes,
    };
}
