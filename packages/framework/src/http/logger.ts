import type { Middleware, RequestContext } from "../types.js";

export interface LogEntry {
    readonly method: string;
    readonly url: string;
    readonly ip: string;
    readonly userAgent: string;
    readonly status: number;
    readonly route: string | null;
    readonly durationMs: number;
}

/** Réglages lus depuis le fichier de configuration. */
export interface LoggerConfig {
    readonly enabled: boolean;
    readonly format: "json" | "text";
}

export interface LoggerOptions {
    readonly format?: LoggerConfig["format"];
    readonly write?: (entry: LogEntry) => void;
    readonly now?: () => number;
}

/** Le kernel sépare le chemin (context.url) et la query (context.query). */
function requestPath(context: RequestContext): string {
    const query = context.query.toString();

    return query === ""
        ? context.url.pathname
        : `${context.url.pathname}?${query}`;
}

function formatText(entry: LogEntry): string {
    return `${entry.method} ${entry.url} ${entry.status} ${entry.durationMs}ms`
        + ` ip=${entry.ip} route=${entry.route ?? "-"}`
        + ` agent=${JSON.stringify(entry.userAgent)}`;
}

export function logger(options: LoggerOptions = {}): Middleware {
    const format = options.format === "text" ? formatText : JSON.stringify;
    const write = options.write
        ?? ((entry: LogEntry) => console.log(format(entry)));
    const now = options.now ?? (() => performance.now());

    return async (context, next) => {
        const start = now();
        // Reste à 500 si la suite de la chaîne lève une exception.
        let status = 500;

        try {
            const response = await next(context);
            status = response.status;
            return response;
        } finally {
            write({
                method: context.method,
                url: requestPath(context),
                ip: context.ip,
                userAgent: context.headers["user-agent"] ?? "",
                status,
                route: context.routeName ?? null,
                durationMs: Math.round((now() - start) * 100) / 100,
            });
        }
    };
}
