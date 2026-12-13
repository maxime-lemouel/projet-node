import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import jwt from "jsonwebtoken";

import { createAuth, getAuth } from "./auth.ts";

const secret = "coverage-secret-with-more-than-thirty-two-characters";
const config = {
    jwt: { secret, expiresInSeconds: 60, issuer: "carnet" },
    bcrypt: { cost: 4 },
};
const auth = createAuth(config);
const noIssuerAuth = createAuth({
    jwt: { secret, expiresInSeconds: 60 },
    bcrypt: { cost: 4 },
});
const ok = { status: 200, headers: {}, body: new Uint8Array() };

function context(headers = {}) {
    return {
        method: "GET",
        url: new URL("http://localhost/x"),
        headers,
        params: {},
        query: new URLSearchParams(),
        ip: "127.0.0.1",
        routeName: undefined,
        version: undefined,
        body: (async function* () {})(),
    };
}

function signedToken(payload, key = secret, header = { alg: "HS256" }) {
    const encodedHeader = Buffer.from(JSON.stringify(header)).toString("base64url");
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const input = `${encodedHeader}.${encodedPayload}`;
    const signature = createHmac("sha256", key).update(input).digest("base64url");

    return `${input}.${signature}`;
}

async function run(middleware, headers = {}) {
    let seen;
    const response = await middleware(context(headers), (next) => {
        seen = next;
        return Promise.resolve(ok);
    });

    return { response, seen };
}

function bearer(token) {
    return { authorization: `Bearer ${token}` };
}

test("signs, verifies, and validates token claims", () => {
    const token = auth.signToken({ sub: "42", role: "admin" });
    const result = auth.verifyToken(token);
    const noIssuerToken = noIssuerAuth.signToken({
        sub: "without-issuer",
        role: "user",
    });

    assert.equal(result.valid, true);
    if (result.valid) {
        assert.equal(result.principal.sub, "42");
        assert.equal(result.principal.role, "admin");
        assert.ok(result.principal.expiresAt > Date.now() / 1000);
    }
    assert.equal(noIssuerAuth.verifyToken(noIssuerToken).valid, true);
    assert.throws(() => auth.signToken({ sub: "", role: "user" }));
    assert.throws(() => auth.signToken({ sub: "42", role: "" }));
});

test("rejects malformed, mismatched, expired, and invalid-claim tokens", () => {
    const otherAuth = createAuth({
        ...config,
        jwt: { ...config.jwt, secret: `${secret}other` },
    });
    const missingIssuer = jwt.sign({ role: "user" }, secret, {
        subject: "1",
        expiresIn: 60,
    });
    const expired = jwt.sign({ role: "user" }, secret, {
        subject: "1",
        issuer: "carnet",
        expiresIn: -10,
    });
    const wrongAlgorithm = jwt.sign({ role: "user" }, secret, {
        algorithm: "HS512",
        subject: "1",
        issuer: "carnet",
        expiresIn: 60,
    });

    assert.deepEqual(auth.verifyToken("garbage"), {
        valid: false,
        reason: "invalid",
    });
    assert.equal(otherAuth.verifyToken(
        auth.signToken({ sub: "1", role: "user" }),
    ).valid, false);
    assert.equal(auth.verifyToken(missingIssuer).valid, false);
    assert.equal(auth.verifyToken(wrongAlgorithm).valid, false);
    assert.deepEqual(auth.verifyToken(expired), {
        valid: false,
        reason: "expired",
    });

    const future = Math.floor(Date.now() / 1000) + 60;
    const invalidClaims = [
        [signedToken("not-an-object"), noIssuerAuth],
        [signedToken(null), noIssuerAuth],
        [signedToken({ sub: 1, role: "user", exp: future, iss: "carnet" }), auth],
        [signedToken({ sub: "", role: "user", exp: future, iss: "carnet" }), auth],
        [signedToken({ sub: "1", role: 1, exp: future, iss: "carnet" }), auth],
        [signedToken({ sub: "1", role: "", exp: future, iss: "carnet" }), auth],
        [signedToken({ sub: "1", role: "user", iss: "carnet" }), auth],
    ];

    for (const [invalidToken, verifier] of invalidClaims) {
        assert.deepEqual(verifier.verifyToken(invalidToken), {
            valid: false,
            reason: "invalid",
        });
    }
});

test("authenticates valid bearer headers and rejects invalid ones", async () => {
    const token = auth.signToken({ sub: "7", role: "user" });
    const validHeaders = [
        bearer(token),
        { authorization: `bearer ${token}` },
    ];

    for (const headers of validHeaders) {
        const { response, seen } = await run(auth.authenticate, headers);

        assert.equal(response.status, 200);
        assert.equal(getAuth(seen)?.sub, "7");
    }

    const invalidHeaders = [
        {},
        { authorization: "Basic abc" },
        { authorization: "Bearer" },
        bearer("not-a-token"),
        bearer(jwt.sign({ role: "user" }, secret, {
            subject: "7",
            issuer: "carnet",
            expiresIn: -10,
        })),
    ];

    for (const headers of invalidHeaders) {
        const { response, seen } = await run(auth.authenticate, headers);

        assert.equal(response.status, 401);
        assert.equal(seen, undefined);
        assert.equal(response.headers["www-authenticate"] === "Bearer", !headers.authorization);
    }

    const { response: publicResponse } = await run(
        auth.authenticate,
        bearer(token),
    );
    assert.equal(publicResponse.status, 200);
    assert.equal(getAuth(context()), undefined);
});

test("reuses authentication context and enforces roles", async () => {
    const adminToken = auth.signToken({ sub: "1", role: "admin" });
    const userToken = auth.signToken({ sub: "2", role: "user" });
    const adminHeaders = bearer(adminToken);

    assert.throws(() => auth.requireRole());
    assert.throws(() => auth.requireRole("admin", ""));
    assert.equal((await run(auth.requireRole("admin"), {})).response.status, 401);
    assert.equal(
        (await run(auth.requireRole("admin"), bearer("invalid"))).response.status,
        401,
    );
    assert.equal(
        (await run(auth.requireRole("admin"), bearer(userToken))).response.status,
        403,
    );
    assert.equal(
        (await run(auth.requireRole("admin", "editor"), adminHeaders))
            .response.status,
        200,
    );

    let authenticatedContext;
    await auth.authenticate(context(adminHeaders), (authenticated) => {
        authenticatedContext = authenticated;
        return Promise.resolve(ok);
    });
    assert.ok(authenticatedContext);
    let reusedContext;
    await auth.authenticate(authenticatedContext, (authenticated) => {
        reusedContext = authenticated;
        return Promise.resolve(ok);
    });
    assert.equal(reusedContext, authenticatedContext);
    assert.equal(
        (await auth.requireRole("admin")(authenticatedContext, () =>
            Promise.resolve(ok)
        )).status,
        200,
    );

    const principalSymbol = Object.getOwnPropertySymbols(
        authenticatedContext,
    )[0];
    assert.ok(principalSymbol);
    let principalReads = 0;
    const unstableContext = new Proxy(authenticatedContext, {
        get(target, property, receiver) {
            if (property === principalSymbol) {
                principalReads += 1;
                return principalReads === 1
                    ? Reflect.get(target, property, receiver)
                    : undefined;
            }

            return Reflect.get(target, property, receiver);
        },
    });
    assert.equal(
        (await auth.requireRole("admin")(unstableContext, () =>
            Promise.resolve(ok)
        )).status,
        401,
    );
});

test("hashes and verifies passwords with byte limits", async () => {
    await assert.rejects(auth.hashPassword(""), /non-empty/);
    await assert.rejects(auth.hashPassword("x".repeat(73)), /72 bytes/);
    await assert.rejects(auth.hashPassword("é".repeat(37)), /72 bytes/);

    const hash = await auth.hashPassword("a valid password");

    assert.match(hash, /^\$2[aby]\$04\$/);
    assert.equal(await auth.hashPassword("a".repeat(72)).then(() => true), true);
    assert.equal(await auth.verifyPassword("a valid password", hash), true);
    assert.equal(await auth.verifyPassword("wrong password", hash), false);
    assert.equal(await auth.verifyPassword("x", ""), false);
    assert.equal(await auth.verifyPassword("x".repeat(73), hash), false);
    assert.equal(
        await auth.verifyPassword("x", `$2b$00$${"a".repeat(53)}`),
        false,
    );
});
