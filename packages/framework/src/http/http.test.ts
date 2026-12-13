import { Buffer } from "node:buffer";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

import { validateFrameworkConfig } from "../config.js";
import { createKernel, type Kernel } from "../kernel.js";
import { Route } from "../router.js";
import type {
    FrameworkConfig,
    FrameworkResponse,
    Middleware,
    RequestContext,
} from "../types.js";
import { runChain } from "./chain.js";
import { compression, selectEncoding } from "./compression.js";
import { createHttpMiddleware } from "./middlewares.js";
import { rateLimit } from "./rate-limit.js";
import { securityHeaders } from "./security.js";
import { createSerializer, serialize } from "./serializer.js";

const config: FrameworkConfig = {
    server: {
        host: "127.0.0.1",
        port: 0,
        shutdownTimeoutMs: 250,
        trustProxy: false,
    },
    routing: { defaultVersion: "v1" },
    http: {
        cors: {
            enabled: true,
            origins: ["https://app.example"],
            methods: ["GET", "POST"],
            allowedHeaders: ["content-type"],
            exposedHeaders: ["retry-after"],
            credentials: false,
            maxAgeSeconds: 600,
        },
        compression: { threshold: 100 },
        rateLimit: { limit: 100, windowMs: 1000 },
    },
};

const context: RequestContext = {
    method: "GET",
    url: new URL("http://localhost/"),
    headers: {},
    params: {},
    query: new URLSearchParams(),
    ip: "1.1.1.1",
    routeName: undefined,
    version: undefined,
    body: (async function* () {})(),
};

const ok = async (): Promise<FrameworkResponse> => ({
    status: 200,
    headers: { "content-type": "application/json" },
    body: Buffer.from("a".repeat(500)),
});

describe("runChain", () => {
    it("exécute les middlewares en oignon puis la fin de chaîne", async () => {
        const steps: string[] = [];
        const step = (name: string): Middleware => async (ctx, next) => {
            steps.push(`${name}:avant`);
            const response = await next(ctx);
            steps.push(`${name}:après`);
            return response;
        };

        await runChain([step("a"), step("b")], context, async () => {
            steps.push("fin");
            return ok();
        });

        expect(steps).toEqual(
            ["a:avant", "b:avant", "fin", "b:après", "a:après"],
        );
    });

    it("refuse un double appel à next", async () => {
        const twice: Middleware = async (ctx, next) => {
            await next(ctx);
            return next(ctx);
        };

        await expect(runChain([twice], context, ok)).rejects.toThrow("next()");
    });
});

describe("serialize", () => {
    it("produit du JSON avec le statut 200 par défaut", async () => {
        const response = await serialize({ format: "json", data: { a: 1 } });

        expect(response.status).toBe(200);
        expect(response.headers["content-length"]).toBe("7");
    });

    it("accepte un format ajouté et refuse un format inconnu", async () => {
        const custom = createSerializer({
            text: {
                contentType: "text/plain; charset=utf-8",
                encode: (data) => Buffer.from(String(data)),
            },
        });
        const response = await custom({ format: "text", data: "salut" });

        expect(response.headers["content-type"]).toMatch(/^text\/plain/);
        await expect(serialize({ format: "xml", data: 1 })).rejects.toThrow();
    });
});

describe("rateLimit", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("glisse au rythme des événements d'expiration", async () => {
        vi.useFakeTimers({
            toFake: ["setTimeout", "clearTimeout", "performance"],
        });
        const limiter = rateLimit({ limit: 2, windowMs: 10_000 });
        const call = () => limiter(context, ok);

        expect((await call()).status).toBe(200);
        vi.advanceTimersByTime(6_000);
        expect((await call()).status).toBe(200);
        vi.advanceTimersByTime(1_000);
        const refused = await call();
        expect(refused.status).toBe(429);
        expect(refused.headers["retry-after"]).toBe("3");
        vi.advanceTimersByTime(3_000);
        expect((await call()).status).toBe(200);
        expect((await call()).status).toBe(429);

        vi.advanceTimersByTime(10_000);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("annule ses minuteries avec dispose", async () => {
        vi.useFakeTimers();
        const limiter = rateLimit({ limit: 2, windowMs: 10_000 });
        await limiter(context, ok);

        limiter.dispose();

        expect(vi.getTimerCount()).toBe(0);
    });
});

describe("compression", () => {
    it("respecte Accept-Encoding et ajoute Vary", async () => {
        const response = await compression({ threshold: 100 })(
            { ...context, headers: { "accept-encoding": "gzip" } },
            ok,
        );

        expect(response.headers["content-encoding"]).toBe("gzip");
        expect(response.headers["vary"]).toBe("Accept-Encoding");
        if (!(response.body instanceof Uint8Array)) {
            throw new Error("Expected a buffered compressed response");
        }

        expect(gunzipSync(response.body).length).toBe(500);
    });

    it("ne compresse pas sous la taille minimale", async () => {
        const response = await compression({ threshold: 501 })(context, ok);

        expect(response.headers["content-encoding"]).toBeUndefined();
    });

    it("tient compte des poids q", () => {
        expect(selectEncoding("br;q=0, gzip;q=0.5")).toBe("gzip");
        expect(selectEncoding("identity")).toBeUndefined();
    });
});

describe("validation", () => {
    it("nomme la valeur fautive", () => {
        expect(() => validateFrameworkConfig({
            ...config,
            http: { rateLimit: { limit: 0, windowMs: 1000 } },
        })).toThrow("rateLimit.limit");
        expect(() => validateFrameworkConfig({
            ...config,
            http: {
                cors: {
                    ...config.http!.cors!,
                    origins: ["*"],
                    credentials: true,
                },
            },
        })).toThrow("cors.credentials");
    });
});

describe("avec le kernel", () => {
    let kernel: Kernel | undefined;

    afterEach(async () => {
        await kernel?.stop();
        Route.clear();
    });

    async function start(): Promise<string> {
        Route.get("/ok", async () => ({ format: "json", data: 1 }));
        Route.get("/boom", async () => {
            throw new Error("boom");
        });
        kernel = createKernel({
            config,
            runChain,
            serialize,
            middleware: createHttpMiddleware(config).middleware,
            defaultHeaders: securityHeaders(),
        });
        await kernel.boot();
        const address = await kernel.start();
        return `http://127.0.0.1:${address.port}`;
    }

    it("pose sécurité et CORS sur les succès et les erreurs", async () => {
        const base = await start();

        for (const path of ["/v1/ok", "/v1/absent", "/v1/boom"]) {
            const response = await fetch(base + path, {
                headers: { origin: "https://app.example" },
            });

            expect(response.headers.get("x-content-type-options"))
                .toBe("nosniff");
            expect(response.headers.get("access-control-allow-origin"))
                .toBe("https://app.example");
        }
    });

    it("refuse une origine non autorisée avec un 403", async () => {
        const base = await start();
        const response = await fetch(`${base}/v1/ok`, {
            headers: { origin: "https://pirate.example" },
        });

        expect(response.status).toBe(403);
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });

    it("accepte une requête de même origine", async () => {
        const base = await start();
        const response = await fetch(`${base}/v1/ok`, {
            headers: { origin: base },
        });

        expect(response.status).toBe(200);
    });

    it("exécute les middlewares global, groupes puis route", async () => {
        const steps: string[] = [];
        const step = (name: string): Middleware => async (ctx, next) => {
            steps.push(name);
            return next(ctx);
        };

        Route.group({ prefix: "/a", middleware: [step("externe")] }, () => {
            Route.group({ prefix: "/b", middleware: [step("interne")] }, () => {
                Route.get("/c", async () => ({ format: "json", data: 1 }))
                    .middleware(step("route"));
            });
        });
        kernel = createKernel({
            config,
            runChain,
            serialize,
            middleware: [step("global")],
        });
        await kernel.boot();
        const address = await kernel.start();

        await fetch(`http://127.0.0.1:${address.port}/v1/a/b/c`);

        expect(steps).toEqual(["global", "externe", "interne", "route"]);
    });

    it("répond à la pré-vérification OPTIONS", async () => {
        const base = await start();
        const response = await fetch(`${base}/v1/ok`, {
            method: "OPTIONS",
            headers: {
                origin: "https://app.example",
                "access-control-request-method": "GET",
            },
        });

        expect(response.status).toBe(204);
        expect(response.headers.get("access-control-allow-methods"))
            .toBe("GET, POST");
    });
});
