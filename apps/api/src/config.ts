import type { FrameworkConfig } from "@carnet/framework";

const host = process.env["HOST"];
const port = process.env["PORT"];
const corsOrigins = process.env["CORS_ORIGINS"];

function numberFromEnv(name: string, fallback: number): number {
    const value = process.env[name];

    return value === undefined || value.trim() === ""
        ? fallback
        : Number(value);
}

export const config = {
    server: {
        host: host === undefined || host.trim() === ""
            ? "0.0.0.0"
            : host,
        port: port === undefined || port.trim() === ""
            ? 3000
            : Number(port),
        shutdownTimeoutMs: 8000,
        trustProxy: process.env["TRUST_PROXY"] === "true",
    },
    routing: {
        defaultVersion: "v1",
    },
    http: {
        cors: {
            // Liste séparée par des virgules ; vide = aucune origine autorisée.
            origins: (corsOrigins ?? "")
                .split(",")
                .map((origin) => origin.trim())
                .filter((origin) => origin !== ""),
            methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
            allowedHeaders: ["content-type", "authorization"],
            exposedHeaders: ["retry-after"],
            credentials: false,
            maxAgeSeconds: 600,
        },
        security: {
            hstsMaxAgeSeconds: 15_552_000,
        },
        rateLimit: {
            limit: numberFromEnv("RATE_LIMIT_MAX", 100),
            windowMs: numberFromEnv("RATE_LIMIT_WINDOW_MS", 60_000),
        },
        compression: {
            threshold: 1024,
        },
    },
} satisfies FrameworkConfig;