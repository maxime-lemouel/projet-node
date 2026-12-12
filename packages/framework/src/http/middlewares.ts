import type { FrameworkConfig, Middleware } from "../types.js";
import { compression } from "./compression.js";
import { cors } from "./cors.js";
import { errorHandler } from "./error-handler.js";
import { logger } from "./logger.js";
import { rateLimit } from "./rate-limit.js";

export interface HttpMiddleware {
    readonly middleware: readonly Middleware[];
    /** Libère les ressources (minuteries) à l'arrêt. */
    dispose(): void;
}

/**
 * Middlewares globaux, du plus externe au plus interne.
 *
 * Le gestionnaire d'erreurs est placé deux fois : à l'extérieur, il rattrape
 * les exceptions de cors et compression ; à l'intérieur, il transforme celles
 * des routes en 500, qui reçoivent alors les en-têtes CORS.
 * Le rate limit vient après cors : une pré-vérification ne consomme rien.
 */
export function createHttpMiddleware(
    config: FrameworkConfig,
): HttpMiddleware {
    const http = config.http ?? {};
    const limiter = http.rateLimit === undefined
        ? undefined
        : rateLimit(http.rateLimit);

    return {
        middleware: [
            ...(http.logger?.enabled === true
                ? [logger({ format: http.logger.format })]
                : []),
            errorHandler(),
            ...(http.cors?.enabled === true ? [cors(http.cors)] : []),
            ...(http.compression === undefined
                ? []
                : [compression(http.compression)]),
            errorHandler(),
            ...(limiter === undefined ? [] : [limiter]),
        ],
        dispose: () => limiter?.dispose(),
    };
}
