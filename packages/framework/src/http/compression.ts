import { promisify } from "node:util";
import { brotliCompress, constants, deflate, gzip } from "node:zlib";

import type { Middleware } from "../types.js";
import { appendVary, lowerCaseHeaders } from "./headers.js";

export interface CompressionOptions {
    /** Taille (en octets) à partir de laquelle le corps est compressé. */
    readonly threshold: number;
}

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const deflateAsync = promisify(deflate);

// Ordre = préférence du serveur à qualité égale.
const ENCODERS = {
    br: (body: Uint8Array) => brotli(body, {
        // La qualité maximale (défaut) est trop lente pour du temps réel.
        params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
    }),
    gzip: (body: Uint8Array) => gzipAsync(body),
    deflate: (body: Uint8Array) => deflateAsync(body),
};

type Encoding = keyof typeof ENCODERS;
const ENCODINGS: readonly Encoding[] = ["br", "gzip", "deflate"];

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml)|image\/svg\+xml|[^;]+\+(json|xml))/i;

/** Choisit l'encodage d'après Accept-Encoding (avec les poids q). */
export function selectEncoding(
    acceptEncoding: string | undefined,
): Encoding | undefined {
    const weights = new Map<string, number>();

    for (const part of (acceptEncoding ?? "").split(",")) {
        const [name = "", ...parameters] = part.split(";").map(
            (item) => item.trim().toLowerCase(),
        );
        const q = parameters.find((item) => item.startsWith("q="));

        if (name !== "") {
            weights.set(name, q === undefined ? 1 : Number(q.slice(2)) || 0);
        }
    }

    let selected: Encoding | undefined;
    let best = 0;

    for (const encoding of ENCODINGS) {
        const weight = weights.get(encoding) ?? weights.get("*") ?? 0;

        if (weight > best) {
            selected = encoding;
            best = weight;
        }
    }

    return selected;
}

export function compression(options: CompressionOptions): Middleware {
    return async (context, next) => {
        const response = await next(context);
        const headers = lowerCaseHeaders(response.headers);
        const { body } = response;

        // Les flux ne sont pas compressés : leur taille est inconnue.
        if (
            !(body instanceof Uint8Array)
            || body.byteLength < options.threshold
            || response.status === 206
            || headers["content-encoding"] !== undefined
            || headers["cache-control"]?.includes("no-transform") === true
            || !COMPRESSIBLE.test(headers["content-type"] ?? "")
        ) {
            return response;
        }

        // Vary même sans compression : la réponse dépend de Accept-Encoding.
        const varied = appendVary(headers, "Accept-Encoding");
        const encoding = selectEncoding(context.headers["accept-encoding"]);

        if (encoding === undefined) {
            return { ...response, headers: varied };
        }

        const compressed = await ENCODERS[encoding](body);

        return {
            status: response.status,
            headers: {
                ...varied,
                "content-encoding": encoding,
                "content-length": String(compressed.byteLength),
            },
            body: compressed,
        };
    };
}
