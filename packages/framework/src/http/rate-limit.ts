import type { Middleware } from "../types.js";
import { errorResponse } from "./error-response.js";

export interface RateLimitOptions {
    /** Nombre maximal de requêtes par fenêtre et par IP. */
    readonly limit: number;
    readonly windowMs: number;
}

export type RateLimiter = Middleware & {
    /** Annule toutes les minuteries (à appeler à l'arrêt). */
    dispose(): void;
};

interface Hit {
    readonly expiresAt: number;
    readonly timer: NodeJS.Timeout;
}

/**
 * Limite de débit à fenêtre glissante, en mémoire.
 *
 * Chaque requête acceptée programme son propre événement d'expiration,
 * `windowMs` plus tard, qui la retire de la fenêtre. Aucune minuterie
 * périodique : sans trafic, il ne reste ni entrée ni minuterie.
 * Les requêtes refusées ne sont pas comptées.
 */
export function rateLimit(options: RateLimitOptions): RateLimiter {
    const windows = new Map<string, Hit[]>();

    // Toutes les durées sont égales : la plus ancienne expire en premier.
    const expire = (ip: string): void => {
        const hits = windows.get(ip);
        hits?.shift();

        if (hits?.length === 0) {
            windows.delete(ip);
        }
    };

    const middleware: Middleware = async (context, next) => {
        const hits = windows.get(context.ip) ?? [];
        const oldest = hits[0];

        if (oldest !== undefined && hits.length >= options.limit) {
            const retryAfter = Math.max(
                1,
                Math.ceil((oldest.expiresAt - performance.now()) / 1000),
            );

            return errorResponse(
                429,
                "TOO_MANY_REQUESTS",
                "Too many requests",
                { "retry-after": String(retryAfter) },
            );
        }

        const timer = setTimeout(expire, options.windowMs, context.ip);
        // Une fenêtre en cours ne doit pas empêcher le processus de finir.
        timer.unref();
        hits.push({
            expiresAt: performance.now() + options.windowMs,
            timer,
        });
        windows.set(context.ip, hits);

        return next(context);
    };

    return Object.assign(middleware, {
        dispose(): void {
            for (const hits of windows.values()) {
                hits.forEach((hit) => clearTimeout(hit.timer));
            }

            windows.clear();
        },
    });
}
