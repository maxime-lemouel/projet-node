import type { Middleware } from "../types.js";
import { errorResponse } from "./error-response.js";

export interface RateLimitOptions {
    /** Nombre maximal de requêtes par fenêtre et par IP. */
    readonly limit: number;
    readonly windowMs: number;
}

/**
 * Limite de débit à fenêtre glissante, en mémoire.
 *
 * On garde l'instant de chaque requête acceptée : à tout moment, au plus
 * `limit` requêtes ont été acceptées sur les `windowMs` précédentes.
 * Les requêtes refusées ne sont pas comptées.
 */
export function rateLimit(
    options: RateLimitOptions,
    now: () => number = () => performance.now(),
): Middleware {
    const hits = new Map<string, number[]>();
    let lastSweep = now();

    /** Évite que la mémoire grossisse avec les IP qui ne reviennent pas. */
    const sweep = (time: number): void => {
        for (const [ip, times] of hits) {
            if ((times.at(-1) ?? 0) <= time - options.windowMs) {
                hits.delete(ip);
            }
        }

        lastSweep = time;
    };

    return async (context, next) => {
        const time = now();

        if (time - lastSweep >= options.windowMs) {
            sweep(time);
        }

        const recent = (hits.get(context.ip) ?? []).filter(
            (hit) => hit > time - options.windowMs,
        );
        hits.set(context.ip, recent);

        if (recent.length >= options.limit) {
            const oldest = recent[0] ?? time;
            const retryAfter = Math.max(
                1,
                Math.ceil((oldest + options.windowMs - time) / 1000),
            );

            return errorResponse(
                429,
                "TOO_MANY_REQUESTS",
                "Too many requests",
                { "retry-after": String(retryAfter) },
            );
        }

        recent.push(time);
        return next(context);
    };
}
