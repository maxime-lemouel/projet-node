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
            enabled: process.env["CORS_ENABLED"] !== "false",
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
            headers: {
                "x-content-type-options": "nosniff",
                "x-frame-options": "DENY",
                "referrer-policy": "no-referrer",
                "content-security-policy":
                    "default-src 'none'; frame-ancestors 'none'",
                "cross-origin-resource-policy": "same-origin",
                "strict-transport-security":
                    "max-age=15552000; includeSubDomains",
            },
        },
        rateLimit: {
            limit: numberFromEnv("RATE_LIMIT_MAX", 100),
            windowMs: numberFromEnv("RATE_LIMIT_WINDOW_MS", 60_000),
        },
        compression: {
            threshold: 1024,
        },
        logger: {
            enabled: true,
            format: process.env["LOG_FORMAT"] === "text" ? "text" : "json",
        },
    },
} satisfies FrameworkConfig;