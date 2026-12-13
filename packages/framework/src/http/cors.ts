import type { Middleware, RequestContext } from "../types.js";
import { errorResponse } from "./error-response.js";
import { appendVary } from "./headers.js";

export interface CorsOptions {
    readonly enabled: boolean;
    /** Origines autorisées ; ["*"] autorise toutes les origines. */
    readonly origins: readonly string[];
    readonly methods: readonly string[];
    readonly allowedHeaders: readonly string[];
    readonly exposedHeaders: readonly string[];
    readonly credentials: boolean;
    /** Durée de mise en cache de la pré-vérification, en secondes. */
    readonly maxAgeSeconds: number;
}

/** Un navigateur envoie aussi Origin sur certaines requêtes de même origine. */
function isSameOrigin(origin: string, context: RequestContext): boolean {
    return URL.canParse(origin)
        && new URL(origin).host === context.headers["host"];
}

export function cors(options: CorsOptions): Middleware {
    return async (context, next) => {
        const origin = context.headers["origin"];
        const anyOrigin = options.origins.includes("*");
        const allowed = origin !== undefined
            && (anyOrigin || options.origins.includes(origin));
        const headers: Record<string, string> = {};

        // Refus explicite : la route n'est pas exécutée.
        if (
            origin !== undefined
            && !allowed
            && !isSameOrigin(origin, context)
        ) {
            return errorResponse(
                403,
                "CORS_ORIGIN_FORBIDDEN",
                "Origin not allowed",
                { vary: "Origin" },
            );
        }

        if (allowed) {
            headers["access-control-allow-origin"] = anyOrigin ? "*" : origin;

            if (options.credentials) {
                headers["access-control-allow-credentials"] = "true";
            }
        }

        const isPreflight = context.method === "OPTIONS"
            && origin !== undefined
            && context.headers["access-control-request-method"] !== undefined;

        if (isPreflight) {
            if (allowed) {
                headers["access-control-allow-methods"] =
                    options.methods.join(", ");
                headers["access-control-allow-headers"] =
                    options.allowedHeaders.join(", ");
                headers["access-control-max-age"] =
                    String(options.maxAgeSeconds);
            }

            // Réponse directe : aucune route OPTIONS n'est nécessaire.
            return {
                status: 204,
                headers: anyOrigin ? headers : appendVary(headers, "Origin"),
                body: new Uint8Array(),
            };
        }

        const response = await next(context);

        if (allowed && options.exposedHeaders.length > 0) {
            headers["access-control-expose-headers"] =
                options.exposedHeaders.join(", ");
        }

        const merged = { ...response.headers, ...headers };

        return {
            ...response,
            headers: anyOrigin ? merged : appendVary(merged, "Origin"),
        };
    };
}
