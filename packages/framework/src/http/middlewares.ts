import type { FrameworkConfig, Middleware } from "../types.js";
import { compression } from "./compression.js";
import { cors } from "./cors.js";
import { errorHandler } from "./error-handler.js";
import { logger } from "./logger.js";
import { rateLimit } from "./rate-limit.js";

/**
 * Middlewares globaux, du plus externe au plus interne.
 *
 * 1. logger : mesure toute la requête et voit le statut final ;
 * 2. cors : ses en-têtes doivent aussi figurer sur les 429 et 500, et une
 *    pré-vérification ne doit pas consommer le quota ;
 * 3. compression : compresse tout ce qui remonte ;
 * 4. errorHandler : transforme les exceptions en 500 ;
 * 5. rateLimit : bloque avant d'exécuter la route.
 */
export function createHttpMiddleware(
    config: FrameworkConfig,
): readonly Middleware[] {
    const { cors: corsOptions, compression: compressionOptions, rateLimit: limits } =
        config.http ?? {};

    return [
        logger(),
        ...(corsOptions === undefined ? [] : [cors(corsOptions)]),
        ...(compressionOptions === undefined
            ? []
            : [compression(compressionOptions)]),
        errorHandler(),
        ...(limits === undefined ? [] : [rateLimit(limits)]),
    ];
}
