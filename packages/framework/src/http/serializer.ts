import { Buffer } from "node:buffer";

import type { ControllerResponseSerializer } from "../types.js";
import { lowerCaseHeaders } from "./headers.js";

export interface ResponseFormatter {
    readonly contentType: string;
    encode(data: unknown): Uint8Array | AsyncIterable<Uint8Array>;
}

export const jsonFormatter: ResponseFormatter = {
    contentType: "application/json; charset=utf-8",
    // JSON.stringify(undefined) ne renvoie pas une chaîne : on écrit null.
    encode: (data) => Buffer.from(JSON.stringify(data) ?? "null", "utf8"),
};

/**
 * Crée un sérialiseur. JSON est toujours disponible ; d'autres formats
 * peuvent être ajoutés (ou JSON remplacé) sans modifier le framework.
 */
export function createSerializer(
    formatters: Readonly<Record<string, ResponseFormatter>> = {},
): ControllerResponseSerializer {
    const registry = new Map(
        Object.entries({ json: jsonFormatter, ...formatters }),
    );

    return async (response) => {
        const status = response.status ?? 200;
        const headers = lowerCaseHeaders(response.headers ?? {});

        // Ces statuts n'ont jamais de corps.
        if (status === 204 || status === 304) {
            return { status, headers, body: new Uint8Array() };
        }

        const formatter = registry.get(response.format);

        if (formatter === undefined) {
            throw new Error(`Unknown response format "${response.format}"`);
        }

        const body = formatter.encode(response.data);

        return {
            status,
            headers: {
                "content-type": formatter.contentType,
                ...headers,
                ...(body instanceof Uint8Array
                    ? { "content-length": String(body.byteLength) }
                    : {}),
            },
            body,
        };
    };
}

/** Sérialiseur par défaut : JSON. */
export const serialize: ControllerResponseSerializer = createSerializer();
