import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";

import { createAuth, getAuth } from "./auth.js";
import type {
    AuthConfig,
    FrameworkResponse,
    Middleware,
    RequestContext,
} from "./types.js";

const config: AuthConfig = {
    jwt: { secret: "s".repeat(40), expiresInSeconds: 60, issuer: "carnet" },
    bcrypt: { cost: 4 },
};

const auth = createAuth(config);

function context(headers: Record<string, string> = {}): RequestContext {
    return {
        method: "GET",
        url: new URL("http://localhost/x"),
        headers,
        params: {},
        query: new URLSearchParams(),
        ip: "127.0.0.1",
        routeName: undefined,
        version: undefined,
        body: (async function* () { /* vide */ })(),
    };
}

const ok: FrameworkResponse = {
    status: 200,
    headers: {},
    body: new Uint8Array(),
};

async function run(
    middleware: Middleware,
    headers: Record<string, string>,
): Promise<{ response: FrameworkResponse; seen: RequestContext | undefined }> {
    let seen: RequestContext | undefined;
    const response = await middleware(context(headers), (next) => {
        seen = next;
        return Promise.resolve(ok);
    });

    return { response, seen };
}

function bodyOf(response: FrameworkResponse): {
    error: { code: string; message: string };
} {
    if (!(response.body instanceof Uint8Array)) {
        throw new Error("Expected an error response body");
    }

    const body: unknown = JSON.parse(
        Buffer.from(response.body).toString("utf8"),
    );

    if (
        typeof body !== "object"
        || body === null
        || !("error" in body)
        || typeof body.error !== "object"
        || body.error === null
        || !("code" in body.error)
        || typeof body.error.code !== "string"
        || !("message" in body.error)
        || typeof body.error.message !== "string"
    ) {
        throw new Error("Expected a standard error response");
    }

    return {
        error: {
            code: body.error.code,
            message: body.error.message,
        },
    };
}

const bearer = (token: string): Record<string, string> => ({
    authorization: `Bearer ${token}`,
});

describe("tokens", () => {
    it("signs and verifies a token", () => {
        const token = auth.signToken({ sub: "42", role: "admin" });
        const result = auth.verifyToken(token);

        expect(result.valid).toBe(true);
        if (result.valid) {
            expect(result.principal.sub).toBe("42");
            expect(result.principal.role).toBe("admin");
            expect(result.principal.expiresAt).toBeGreaterThan(Date.now() / 1000);
        }
    });

    it("rejects garbage, wrong secret, wrong issuer and alg none", () => {
        const other = createAuth({
            ...config,
            jwt: { ...config.jwt, secret: "o".repeat(40) },
        });
        const noIssuer = jwt.sign({ role: "a" }, config.jwt.secret, {
            subject: "1",
            expiresIn: 60,
        });
        const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${
            Buffer.from(`{"sub":"1","role":"admin","iss":"carnet","exp":${String(Math.floor(Date.now() / 1000) + 60)}}`).toString("base64url")
        }.`;

        for (const token of [
            "garbage",
            other.signToken({ sub: "1", role: "admin" }),
            noIssuer,
            none,
        ]) {
            expect(auth.verifyToken(token)).toEqual({
                valid: false,
                reason: "invalid",
            });
        }
    });

    it("rejects an HS512 token (algorithm whitelist)", () => {
        const token = jwt.sign({ role: "admin" }, config.jwt.secret, {
            algorithm: "HS512",
            subject: "1",
            issuer: "carnet",
            expiresIn: 60,
        });

        expect(auth.verifyToken(token).valid).toBe(false);
    });

    it("reports an expired token", () => {
        const token = jwt.sign({ role: "a" }, config.jwt.secret, {
            subject: "1",
            issuer: "carnet",
            expiresIn: -10,
        });

        expect(auth.verifyToken(token)).toEqual({
            valid: false,
            reason: "expired",
        });
    });

    it("rejects tokens without sub, role or exp", () => {
        const sign = (payload: object, options: jwt.SignOptions): string =>
            jwt.sign(payload, config.jwt.secret, {
                issuer: "carnet",
                ...options,
            });

        expect(auth.verifyToken(sign({ role: "a" }, { expiresIn: 60 })).valid)
            .toBe(false);
        expect(auth.verifyToken(
            sign({}, { subject: "1", expiresIn: 60 }),
        ).valid).toBe(false);
        expect(auth.verifyToken(
            sign({ role: "a" }, { subject: "1" }),
        ).valid).toBe(false);
    });

    it("refuses empty claims", () => {
        expect(() => auth.signToken({ sub: "", role: "a" })).toThrow();
        expect(() => auth.signToken({ sub: "1", role: "" })).toThrow();
    });
});

describe("authenticate", () => {
    const token = auth.signToken({ sub: "7", role: "user" });

    it("passes the principal to the next middleware", async () => {
        const { response, seen } = await run(auth.authenticate, bearer(token));

        expect(response.status).toBe(200);
        expect(seen === undefined ? undefined : getAuth(seen)).toMatchObject({
            sub: "7",
            role: "user",
        });
    });

    it("accepts a case-insensitive scheme", async () => {
        const { response } = await run(auth.authenticate, {
            authorization: `bearer ${token}`,
        });

        expect(response.status).toBe(200);
    });

    it("answers 401 when the token is missing", async () => {
        const { response, seen } = await run(auth.authenticate, {});

        expect(response.status).toBe(401);
        expect(response.headers["www-authenticate"]).toBe("Bearer");
        expect(bodyOf(response).error.code).toBe("UNAUTHORIZED");
        expect(seen).toBeUndefined();
    });

    it("answers 401 for another scheme, an invalid token and an expired one", async () => {
        const expired = jwt.sign({ role: "a" }, config.jwt.secret, {
            subject: "1",
            issuer: "carnet",
            expiresIn: -5,
        });
        const cases: [Record<string, string>, string][] = [
            [{ authorization: "Basic abc" }, "Invalid authorization header"],
            [{ authorization: "Bearer" }, "Invalid authorization header"],
            [bearer("nope"), "Invalid token"],
            [bearer(expired), "Token expired"],
        ];

        for (const [headers, message] of cases) {
            const { response, seen } = await run(auth.authenticate, headers);

            expect(response.status).toBe(401);
            expect(bodyOf(response).error.message).toBe(message);
            expect(response.headers["www-authenticate"]).toContain("invalid_token");
            expect(seen).toBeUndefined();
        }
    });

    it("never echoes the token", async () => {
        const { response } = await run(auth.authenticate, bearer("secret-value"));

        expect(JSON.stringify(bodyOf(response))).not.toContain("secret-value");
    });

    it("getAuth is undefined on a public route", () => {
        expect(getAuth(context())).toBeUndefined();
    });

    it("keeps the principal when later middlewares copy the context", async () => {
        const { seen } = await run(auth.authenticate, bearer(token));

        if (seen === undefined) {
            throw new Error("Expected an authenticated request context");
        }

        expect(getAuth({ ...seen })?.sub).toBe("7");
    });
});

describe("requireRole", () => {
    const admin = auth.signToken({ sub: "1", role: "admin" });
    const user = auth.signToken({ sub: "2", role: "user" });

    it("lets a matching role through", async () => {
        const { response, seen } = await run(
            auth.requireRole("admin", "editor"),
            bearer(admin),
        );

        expect(response.status).toBe(200);
        expect(seen === undefined ? undefined : getAuth(seen)?.role).toBe("admin");
    });

    it("answers 403 for an insufficient role", async () => {
        const { response, seen } = await run(
            auth.requireRole("admin"),
            bearer(user),
        );

        expect(response.status).toBe(403);
        expect(bodyOf(response).error.code).toBe("FORBIDDEN");
        expect(seen).toBeUndefined();
    });

    it("answers 401, not 403, without a valid token", async () => {
        expect((await run(auth.requireRole("admin"), {})).response.status)
            .toBe(401);
        expect(
            (await run(auth.requireRole("admin"), bearer("bad"))).response.status,
        ).toBe(401);
    });

    it("reuses an authentication done earlier in the chain", async () => {
        let inner: RequestContext | undefined;

        await auth.authenticate(
            context(bearer(admin)),
            (authenticated) => auth.requireRole("admin")(
                authenticated,
                (final) => {
                    inner = final;
                    return Promise.resolve(ok);
                },
            ),
        );

        expect(inner === undefined ? undefined : getAuth(inner)?.sub).toBe("1");
    });

    it("rejects an empty role list at declaration time", () => {
        expect(() => auth.requireRole()).toThrow("at least one");
        expect(() => auth.requireRole("")).toThrow("at least one");
    });
});

describe("passwords", () => {
    it("hashes with the configured cost and verifies", async () => {
        const hash = await auth.hashPassword("correct horse");

        expect(hash).toMatch(/^\$2[aby]\$04\$/);
        expect(await auth.verifyPassword("correct horse", hash)).toBe(true);
        expect(await auth.verifyPassword("wrong", hash)).toBe(false);
    });

    it("uses a different salt each time", async () => {
        expect(await auth.hashPassword("same")).not.toBe(
            await auth.hashPassword("same"),
        );
    });

    it("honours another cost", async () => {
        const slower = createAuth({ ...config, bcrypt: { cost: 5 } });

        expect(await slower.hashPassword("x")).toMatch(/^\$2[aby]\$05\$/);
    });

    it("refuses empty and over-72-byte passwords instead of truncating", async () => {
        await expect(auth.hashPassword("")).rejects.toThrow("non-empty");
        await expect(auth.hashPassword("a".repeat(73))).rejects.toThrow("72");
        // 37 caractères de 2 octets = 74 octets.
        await expect(auth.hashPassword("é".repeat(37))).rejects.toThrow("72");
        await expect(auth.hashPassword("a".repeat(72))).resolves.toBeTypeOf(
            "string",
        );
    });

    it("returns false for a malformed hash or an over-long password", async () => {
        expect(await auth.verifyPassword("x", "not-a-hash")).toBe(false);
        expect(await auth.verifyPassword("x", "")).toBe(false);
        expect(await auth.verifyPassword("a".repeat(100), "$2a$04$abc")).toBe(
            false,
        );
    });
});
