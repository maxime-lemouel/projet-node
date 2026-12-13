import { Buffer } from "node:buffer";

import type { ErrorBody, FrameworkResponse } from "../types.js";

/** Réponse d'erreur au format commun. */
export function errorResponse(
    status: number,
    code: string,
    message: string,
    headers: Readonly<Record<string, string>> = {},
): FrameworkResponse {
    const payload: ErrorBody = { error: { code, message, details: [] } };
    const body = Buffer.from(JSON.stringify(payload), "utf8");

    return {
        status,
        headers: {
            "content-type": "application/json; charset=utf-8",
            "content-length": String(body.byteLength),
            ...headers,
        },
        body,
    };
}
