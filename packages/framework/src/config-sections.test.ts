import { describe, expect, it } from "vitest";

import {
    validateAuthConfig,
    validateDatabaseConfig,
    validateUploadsConfig,
} from "./config-sections.js";
import { validateFrameworkConfig } from "./config.js";

const database = {
    host: "postgres",
    port: 5432,
    database: "carnet",
    user: "carnet",
    password: "pw",
    maxConnections: 10,
    idleTimeoutMs: 30000,
    connectionTimeoutMs: 5000,
};

const auth = {
    jwt: { secret: "x".repeat(32), expiresInSeconds: 3600 },
    bcrypt: { cost: 12 },
};

const uploads = {
    directory: "./uploads",
    maxFileSizeBytes: 1024,
    allowedTypes: { "image/png": ".png" },
};

describe("validateDatabaseConfig", () => {
    it("accepts a valid section", () => {
        expect(() => { validateDatabaseConfig(database); }).not.toThrow();
    });

    it.each([
        [null, "database must be an object"],
        [{ ...database, host: " " }, "database.host must be a non-empty string"],
        [{ ...database, port: 0 }, "database.port must be an integer between 1 and 65535"],
        [{ ...database, port: "5432" }, "database.port"],
        [{ ...database, database: "" }, "database.database"],
        [{ ...database, user: 1 }, "database.user"],
        [{ ...database, password: "" }, "database.password"],
        [{ ...database, maxConnections: 0 }, "database.maxConnections"],
        [{ ...database, idleTimeoutMs: -1 }, "database.idleTimeoutMs must be a positive integer"],
        [{ ...database, connectionTimeoutMs: 1.5 }, "database.connectionTimeoutMs"],
    ])("rejects %j", (value, message) => {
        expect(() => { validateDatabaseConfig(value); }).toThrow(message);
    });
});

describe("validateAuthConfig", () => {
    it("accepts a valid section, with or without issuer", () => {
        expect(() => { validateAuthConfig(auth); }).not.toThrow();
        expect(() => {
            validateAuthConfig({
                ...auth,
                jwt: { ...auth.jwt, issuer: "carnet" },
            });
        }).not.toThrow();
    });

    it.each([
        [{ ...auth, jwt: { ...auth.jwt, secret: "CHANGE_ME" } }, "auth.jwt.secret must be a string of at least 32 characters"],
        [{ ...auth, jwt: { ...auth.jwt, expiresInSeconds: 0 } }, "auth.jwt.expiresInSeconds"],
        [{ ...auth, jwt: { ...auth.jwt, issuer: "" } }, "auth.jwt.issuer"],
        [{ ...auth, jwt: undefined }, "auth.jwt must be an object"],
        [{ ...auth, bcrypt: { cost: 3 } }, "auth.bcrypt.cost must be an integer between 4 and 31"],
        [{ ...auth, bcrypt: { cost: 32 } }, "auth.bcrypt.cost"],
        [{ ...auth, bcrypt: { cost: 10.5 } }, "auth.bcrypt.cost"],
        [{ jwt: auth.jwt }, "auth.bcrypt must be an object"],
    ])("rejects %j", (value, message) => {
        expect(() => { validateAuthConfig(value); }).toThrow(message);
    });
});

describe("validateUploadsConfig", () => {
    it("accepts a valid section", () => {
        expect(() => { validateUploadsConfig(uploads); }).not.toThrow();
    });

    it.each([
        [{ ...uploads, directory: "" }, "uploads.directory"],
        [{ ...uploads, maxFileSizeBytes: 0 }, "uploads.maxFileSizeBytes"],
        [{ ...uploads, allowedTypes: {} }, "at least one type"],
        [{ ...uploads, allowedTypes: { PNG: ".png" } }, "MIME type"],
        [{ ...uploads, allowedTypes: { "image/png": "png" } }, "extension"],
        [{ ...uploads, allowedTypes: { "image/png": ".PNG" } }, "extension"],
        [{ ...uploads, allowedTypes: { "text/html": ".html" } }, "can run scripts"],
        [{ ...uploads, allowedTypes: { "image/svg+xml": ".svg" } }, "can run scripts"],
    ])("rejects %j", (value, message) => {
        expect(() => { validateUploadsConfig(value); }).toThrow(message);
    });
});

describe("validateFrameworkConfig with optional sections", () => {
    const base = {
        server: { host: "0.0.0.0", port: 3000, shutdownTimeoutMs: 1000, trustProxy: false },
        routing: { defaultVersion: "v1" },
    };

    it("accepts a config without the sections or with all of them", () => {
        expect(() => { validateFrameworkConfig(base); }).not.toThrow();
        expect(() => {
            validateFrameworkConfig({ ...base, database, auth, uploads });
        }).not.toThrow();
    });

    it("validates each section when present", () => {
        expect(() => { validateFrameworkConfig({ ...base, database: {} }); })
            .toThrow("database.host");
        expect(() => { validateFrameworkConfig({ ...base, auth: {} }); })
            .toThrow("auth.jwt");
        expect(() => { validateFrameworkConfig({ ...base, uploads: 3 }); })
            .toThrow("uploads must be an object");
    });
});
