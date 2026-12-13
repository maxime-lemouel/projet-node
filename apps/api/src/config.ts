import type { FrameworkConfig } from "@carnet/framework";

const host = process.env["HOST"];
const port = process.env["PORT"];
const corsOrigins = process.env["CORS_ORIGINS"];

/** Lit une variable d'environnement ; chaîne vide si absente. */
function stringFromEnv(name: string): string {
    return process.env[name] ?? "";
}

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
    // Aucun secret n'a de valeur par défaut : une variable absente donne une
    // chaîne vide, et le kernel refuse de démarrer en nommant la valeur.
    database: {
        host: stringFromEnv("DB_HOST"),
        port: numberFromEnv("DB_PORT", 5432),
        database: stringFromEnv("DB_NAME"),
        user: stringFromEnv("DB_USER"),
        password: stringFromEnv("DB_PASSWORD"),
        maxConnections: numberFromEnv("DB_POOL_MAX", 10),
        idleTimeoutMs: 30_000,
        connectionTimeoutMs: 5_000,
    },
    auth: {
        jwt: {
            secret: stringFromEnv("JWT_SECRET"),
            expiresInSeconds: numberFromEnv("JWT_EXPIRES_IN_SECONDS", 3600),
        },
        bcrypt: {
            cost: numberFromEnv("BCRYPT_COST", 12),
        },
    },
    uploads: {
        directory: stringFromEnv("UPLOAD_DIR") === ""
            ? "./uploads"
            : stringFromEnv("UPLOAD_DIR"),
        maxFileSizeBytes: numberFromEnv("UPLOAD_MAX_BYTES", 5 * 1024 * 1024),
        allowedTypes: {
            "image/png": ".png",
            "image/jpeg": ".jpg",
            "image/gif": ".gif",
            "image/webp": ".webp",
        },
    },
} satisfies FrameworkConfig;