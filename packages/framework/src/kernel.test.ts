import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
    createKernel,
    resolveClientIp,
    toKernelAddress,
    type Kernel,
    type KernelOptions,
} from "./kernel.js";
import { Route } from "./router.js";
import type {
    Controller,
    ControllerResponse,
    ControllerResponseSerializer,
    ErrorBody,
    FrameworkConfig,
    FrameworkResponse,
    Middleware,
    Next,
    RunChain,
} from "./types.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const defaultConfig: FrameworkConfig = {
    server: {
        host: "127.0.0.1",
        port: 0,
        shutdownTimeoutMs: 250,
        trustProxy: false,
    },
    routing: {
        defaultVersion: "v1",
    },
};

const defaultSerializer: ControllerResponseSerializer = async (
    response,
): Promise<FrameworkResponse> => ({
    status: response.status ?? 200,
    headers: {
        "content-type": "application/json; charset=utf-8",
        ...response.headers,
    },
    body: encoder.encode(JSON.stringify(response.data)),
});

const defaultRunChain: RunChain = async (
    middlewares,
    context,
    final,
): Promise<FrameworkResponse> => {
    const next = middlewares.reduceRight<Next>(
        (downstream, middleware) => async (nextContext) => middleware(
            nextContext,
            downstream,
        ),
        final,
    );

    return next(context);
};

interface KernelOverrides {
    readonly config?: unknown;
    readonly middleware?: readonly Middleware[];
    readonly runChain?: RunChain;
    readonly serialize?: ControllerResponseSerializer;
    readonly onBoot?: () => Promise<void>;
    readonly onShutdown?: () => Promise<void>;
}

interface StartedKernel {
    readonly kernel: Kernel;
    readonly baseUrl: string;
}

const trackedKernels: Kernel[] = [];

function makeConfig(
    serverOverrides: Partial<FrameworkConfig["server"]> = {},
): FrameworkConfig {
    return {
        server: {
            ...defaultConfig.server,
            ...serverOverrides,
        },
        routing: defaultConfig.routing,
    };
}

function makeKernel(overrides: KernelOverrides = {}): Kernel {
    const options: KernelOptions = {
        config: overrides.config === undefined ? makeConfig() : overrides.config,
        ...(overrides.middleware === undefined
            ? {}
            : { middleware: overrides.middleware }),
        runChain: overrides.runChain ?? defaultRunChain,
        serialize: overrides.serialize ?? defaultSerializer,
        ...(overrides.onBoot === undefined ? {} : { onBoot: overrides.onBoot }),
        ...(overrides.onShutdown === undefined
            ? {}
            : { onShutdown: overrides.onShutdown }),
    };
    const kernel = createKernel(options);
    trackedKernels.push(kernel);
    return kernel;
}

async function startKernel(
    overrides: KernelOverrides = {},
): Promise<StartedKernel> {
    const kernel = makeKernel(overrides);
    await kernel.boot();
    const address = await kernel.start();

    return {
        kernel,
        baseUrl: `http://${address.host}:${address.port}`,
    };
}

function jsonController(
    data: unknown,
): Controller {
    return async () => ({
        format: "json",
        data,
    });
}

function errorBody(
    code: string,
    message: string,
): ErrorBody {
    return {
        error: {
            code,
            message,
            details: [],
        },
    };
}

function frameworkStream(
    body: AsyncIterable<Uint8Array>,
    headers: Readonly<Record<string, string>> = {},
): ControllerResponseSerializer {
    return async (): Promise<FrameworkResponse> => ({
        status: 200,
        headers,
        body,
    });
}

async function readRequestBody(
    body: AsyncIterable<Uint8Array>,
): Promise<string> {
    const chunks: Uint8Array[] = [];

    for await (const chunk of body) {
        chunks.push(chunk);
    }

    return decoder.decode(Buffer.concat(chunks));
}

beforeEach(() => {
    Route.clear();
});

afterEach(async () => {
    const kernels = trackedKernels.splice(0);

    for (const kernel of kernels) {
        await kernel.stop().catch(() => undefined);
    }

    Route.clear();
});

describe("toKernelAddress", () => {
    it("converts a TCP address", () => {
        expect(toKernelAddress({
            address: "127.0.0.1",
            family: "IPv4",
            port: 43210,
        })).toEqual({
            host: "127.0.0.1",
            port: 43210,
        });
    });

    it("rejects an unavailable address", () => {
        expect(() => toKernelAddress(null)).toThrow(
            "HTTP server is not listening",
        );
    });

    it("rejects a non-TCP address", () => {
        expect(() => toKernelAddress("/tmp/framework.sock")).toThrow(
            "HTTP server did not expose a TCP address",
        );
    });
});

describe("resolveClientIp", () => {
    it("returns an empty string when the socket has no address", () => {
        expect(resolveClientIp(undefined, {}, false)).toBe("");
    });
});

describe("Kernel lifecycle", () => {
    it("validates the configuration during boot, not during creation", async () => {
        const kernel = makeKernel({ config: null });

        await expect(kernel.boot()).rejects.toThrow("config must be an object");
    });

    it("finalizes routes before calling onBoot", async () => {
        Route.get("/ready", jsonController({ ready: true }));
        let resolvedDuringBoot = "";
        const kernel = makeKernel({
            onBoot: async () => {
                resolvedDuringBoot = Route.resolve("GET", "/v1/ready").type;
            },
        });

        await kernel.boot();

        expect(resolvedDuringBoot).toBe("matched");
        await kernel.stop();
    });

    it("does not call onBoot when route finalization fails", async () => {
        let bootCalls = 0;
        Route.get("/users", jsonController({}));
        Route.get("/users", jsonController({}));
        const kernel = makeKernel({
            onBoot: async () => {
                bootCalls += 1;
            },
        });

        await expect(kernel.boot()).rejects.toThrow("Duplicate route");
        expect(bootCalls).toBe(0);
    });

    it("boots without an onBoot hook", async () => {
        const kernel = makeKernel();

        await expect(kernel.boot()).resolves.toBeUndefined();
        await kernel.stop();
    });

    it("does not declare a health route", async () => {
        const kernel = makeKernel();

        await kernel.boot();

        expect(Route.resolve("GET", "/v1/health").type).toBe("not_found");
        await kernel.stop();
    });

    it("rejects a second boot attempt", async () => {
        const kernel = makeKernel();

        await kernel.boot();
        await expect(kernel.boot()).rejects.toThrow(
            "Kernel has already attempted to boot",
        );
        await kernel.stop();
    });

    it("does not finalize routes when onBoot fails", async () => {
        const kernel = makeKernel({
            onBoot: async () => {
                throw new Error("boot hook failed");
            },
        });

        await expect(kernel.boot()).rejects.toThrow("boot hook failed");
        await expect(kernel.start()).rejects.toThrow(
            "Kernel must be booted before start()",
        );
        await kernel.stop();
    });

    it("rejects a second boot after configuration validation fails", async () => {
        const kernel = makeKernel({ config: null });

        await expect(kernel.boot()).rejects.toThrow("config must be an object");
        await expect(kernel.boot()).rejects.toThrow(
            "Kernel has already attempted to boot",
        );
    });

    it("rejects start before boot", async () => {
        const kernel = makeKernel();

        await expect(kernel.start()).rejects.toThrow(
            "Kernel must be booted before start()",
        );
    });

    it("starts on port zero and returns the actual address", async () => {
        const { kernel, baseUrl } = await startKernel();
        const response = await fetch(`${baseUrl}/v1/unknown`);

        expect(response.status).toBe(404);
        await kernel.stop();
    });

    it("rejects a second start", async () => {
        const kernel = makeKernel();
        await kernel.boot();
        await kernel.start();

        await expect(kernel.start()).rejects.toThrow("Kernel is already started");
        await kernel.stop();
    });

    it("runs onShutdown after boot even when start never succeeded", async () => {
        let shutdownCalls = 0;
        const kernel = makeKernel({
            onShutdown: async () => {
                shutdownCalls += 1;
            },
        });

        await kernel.boot();
        await kernel.stop();

        expect(shutdownCalls).toBe(1);
    });

    it("does not call onShutdown when boot did not succeed", async () => {
        let shutdownCalls = 0;
        const kernel = makeKernel({
            config: null,
            onShutdown: async () => {
                shutdownCalls += 1;
            },
        });

        await expect(kernel.boot()).rejects.toThrow("config must be an object");
        await kernel.stop();

        expect(shutdownCalls).toBe(0);
    });

    it("does nothing on a second stop", async () => {
        let shutdownCalls = 0;
        const kernel = makeKernel({
            onShutdown: async () => {
                shutdownCalls += 1;
            },
        });

        await kernel.boot();
        await kernel.stop();
        await kernel.stop();

        expect(shutdownCalls).toBe(1);
    });

    it("shares the in-progress stop operation between concurrent calls", async () => {
        let releaseShutdown = (): void => {};
        const shutdownGate = new Promise<void>((resolve) => {
            releaseShutdown = resolve;
        });
        const kernel = makeKernel({
            onShutdown: async () => shutdownGate,
        });

        await kernel.boot();
        const firstStop = kernel.stop();
        const secondStop = kernel.stop();

        expect(secondStop).toBe(firstStop);
        releaseShutdown();
        await firstStop;
    });

    it("rejects stop with the onShutdown error after removing signal listeners", async () => {
        const previousSigterm = new Set(process.listeners("SIGTERM"));
        const previousSigint = new Set(process.listeners("SIGINT"));
        const kernel = makeKernel({
            onShutdown: async () => {
                throw new Error("database shutdown failed");
            },
        });

        await kernel.boot();
        await kernel.start();
        const sigtermListener = process.listeners("SIGTERM").find(
            (listener): listener is () => void => !previousSigterm.has(listener),
        );
        const sigintListener = process.listeners("SIGINT").find(
            (listener): listener is () => void => !previousSigint.has(listener),
        );

        await expect(kernel.stop()).rejects.toThrow("database shutdown failed");
        expect(process.listeners("SIGTERM").includes(sigtermListener ?? (() => {}))).toBe(false);
        expect(process.listeners("SIGINT").includes(sigintListener ?? (() => {}))).toBe(false);
        await expect(kernel.stop()).resolves.toBeUndefined();
    });

    it("rejects start after stop", async () => {
        const kernel = makeKernel();

        await kernel.boot();
        await kernel.stop();

        await expect(kernel.start()).rejects.toThrow("Kernel is already stopped");
    });

    it("closes an active server before calling onShutdown", async () => {
        let shutdownCalls = 0;
        const { kernel, baseUrl } = await startKernel({
            onShutdown: async () => {
                shutdownCalls += 1;
            },
        });
        const response = await fetch(`${baseUrl}/v1/not-found`);

        expect(response.status).toBe(404);
        await kernel.stop();
        expect(shutdownCalls).toBe(1);
    });

    it("forces active connections closed after shutdownTimeoutMs", async () => {
        let markControllerStarted = (): void => {};
        let releaseController = (): void => {};
        const controllerStarted = new Promise<void>((resolve) => {
            markControllerStarted = resolve;
        });
        const controllerGate = new Promise<void>((resolve) => {
            releaseController = resolve;
        });

        Route.get("/slow", async () => {
            markControllerStarted();
            await controllerGate;
            return { format: "json", data: { completed: true } };
        });

        const { kernel, baseUrl } = await startKernel({
            config: makeConfig({ shutdownTimeoutMs: 40 }),
        });
        const requestFailed = fetch(`${baseUrl}/v1/slow`).then(
            () => false,
            () => true,
        );

        await controllerStarted;
        await kernel.stop();
        releaseController();

        expect(await requestFailed).toBe(true);
    });

    it("installs SIGTERM and SIGINT listeners and handles SIGTERM directly", async () => {
        let shutdownCalls = 0;
        const previousExitCode = process.exitCode;
        const previousSigterm = new Set(process.listeners("SIGTERM"));
        const previousSigint = new Set(process.listeners("SIGINT"));
        const kernel = makeKernel({
            onShutdown: async () => {
                shutdownCalls += 1;
            },
        });

        await kernel.boot();
        await kernel.start();

        const sigtermListener = process.listeners("SIGTERM").find(
            (listener): listener is () => void => !previousSigterm.has(listener),
        );
        const sigintListener = process.listeners("SIGINT").find(
            (listener): listener is () => void => !previousSigint.has(listener),
        );

        expect(sigtermListener).toBeTypeOf("function");
        expect(sigintListener).toBeTypeOf("function");
        sigtermListener?.();
        await new Promise<void>((resolve) => setImmediate(resolve));

        expect(shutdownCalls).toBe(1);
        expect(process.listeners("SIGTERM").includes(sigtermListener ?? (() => {}))).toBe(false);
        expect(process.listeners("SIGINT").includes(sigintListener ?? (() => {}))).toBe(false);
        process.exitCode = previousExitCode;
    });

    it("sets exitCode when a signal-triggered shutdown fails", async () => {
        const previousExitCode = process.exitCode;
        const previousSigterm = new Set(process.listeners("SIGTERM"));
        const kernel = makeKernel({
            onShutdown: async () => {
                throw new Error("signal shutdown failed");
            },
        });

        await kernel.boot();
        await kernel.start();
        const listener = process.listeners("SIGTERM").find(
            (candidate): candidate is () => void => !previousSigterm.has(candidate),
        );

        listener?.();
        await new Promise<void>((resolve) => setImmediate(resolve));

        expect(process.exitCode).toBe(1);
        process.exitCode = previousExitCode;
    });

    it("rejects a server listen failure and still permits shutdown", async () => {
        let shutdownCalls = 0;
        const kernel = makeKernel({
            config: makeConfig({ host: "192.0.2.1" }),
            onShutdown: async () => {
                shutdownCalls += 1;
            },
        });

        await kernel.boot();
        await expect(kernel.start()).rejects.toBeInstanceOf(Error);
        await kernel.stop();

        expect(shutdownCalls).toBe(1);
    });
});

describe("Kernel request handling", () => {
    it("returns 501 for a method outside HttpMethod without running middleware", async () => {
        let middlewareCalls = 0;
        const middleware: Middleware = async (context, next) => {
            middlewareCalls += 1;
            return next(context);
        };
        const { kernel, baseUrl } = await startKernel({ middleware: [middleware] });

        const response = await fetch(`${baseUrl}/v1/anything`, { method: "PURGE" });

        expect(response.status).toBe(501);
        expect(await response.json()).toEqual(
            errorBody("NOT_IMPLEMENTED", "Method not implemented"),
        );
        expect(middlewareCalls).toBe(0);
        await kernel.stop();
    });

    it("returns 400 for malformed percent encoding through global middleware", async () => {
        let middlewareCalls = 0;
        const middleware: Middleware = async (context, next) => {
            middlewareCalls += 1;
            return next(context);
        };
        const { kernel, baseUrl } = await startKernel({ middleware: [middleware] });

        const response = await fetch(`${baseUrl}/v1/%`);

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual(
            errorBody("BAD_REQUEST", "Bad request"),
        );
        expect(middlewareCalls).toBe(1);
        await kernel.stop();
    });

    it("returns 400 for an encoded NUL through global middleware", async () => {
        let middlewareCalls = 0;
        const middleware: Middleware = async (context, next) => {
            middlewareCalls += 1;
            return next(context);
        };
        const { kernel, baseUrl } = await startKernel({ middleware: [middleware] });

        const response = await fetch(`${baseUrl}/v1/%00`);

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual(
            errorBody("BAD_REQUEST", "Bad request"),
        );
        expect(middlewareCalls).toBe(1);
        await kernel.stop();
    });

    it("returns 404 for a double-slash path", async () => {
        Route.get("/users", jsonController({ users: [] }));
        const { kernel, baseUrl } = await startKernel();

        const response = await fetch(`${baseUrl}//users`);

        expect(response.status).toBe(404);
        await kernel.stop();
    });

    it("passes query parameters separately from the raw pathname", async () => {
        Route.get("/search", async (context) => ({
            format: "json",
            data: {
                q: context.query.get("q"),
                tag: context.query.get("tag"),
                pathname: context.url.pathname,
            },
        }));
        const { kernel, baseUrl } = await startKernel();

        const response = await fetch(
            `${baseUrl}/v1/search?q=hello+world&tag=blue`,
        );

        expect(await response.json()).toEqual({
            q: "hello world",
            tag: "blue",
            pathname: "/v1/search",
        });
        await kernel.stop();
    });

    it("transmet le corps brut comme flux asynchrone", async () => {
        Route.post("/body", async (context) => ({
            format: "json",
            data: { body: await readRequestBody(context.body) },
        }));
        const { kernel, baseUrl } = await startKernel();

        const response = await fetch(`${baseUrl}/v1/body`, {
            method: "POST",
            body: "payload-from-client",
        });

        expect(await response.json()).toEqual({ body: "payload-from-client" });
        await kernel.stop();
    });

    it("uses route params, name and version to build RequestContext", async () => {
        Route.get("/users/{userId}", async (context) => ({
            format: "json",
            data: {
                params: context.params,
                routeName: context.routeName,
                version: context.version,
            },
        })).name("users.show");
        const { kernel, baseUrl } = await startKernel();

        const response = await fetch(`${baseUrl}/v1/users/42`);

        expect(await response.json()).toEqual({
            params: { userId: "42" },
            routeName: "users.show",
            version: "v1",
        });
        await kernel.stop();
    });

    it("runs global then route middlewares in declaration order", async () => {
        const calls: string[] = [];
        const globalMiddleware: Middleware = async (context, next) => {
            calls.push("global-before");
            const response = await next(context);
            calls.push("global-after");
            return response;
        };
        const routeMiddleware: Middleware = async (context, next) => {
            calls.push("route-before");
            const response = await next(context);
            calls.push("route-after");
            return response;
        };

        Route.get("/ordered", jsonController({ ok: true }))
            .middleware(routeMiddleware);
        const { kernel, baseUrl } = await startKernel({
            middleware: [globalMiddleware],
        });

        const response = await fetch(`${baseUrl}/v1/ordered`);

        expect(response.status).toBe(200);
        expect(calls).toEqual([
            "global-before",
            "route-before",
            "route-after",
            "global-after",
        ]);
        await kernel.stop();
    });

    it("runs global middleware for 404 and 405 responses", async () => {
        let middlewareCalls = 0;
        const middleware: Middleware = async (context, next) => {
            middlewareCalls += 1;
            return next(context);
        };
        Route.get("/items", jsonController({ items: [] }));
        const { kernel, baseUrl } = await startKernel({ middleware: [middleware] });

        const notFound = await fetch(`${baseUrl}/v1/missing`);
        const methodNotAllowed = await fetch(`${baseUrl}/v1/items`, {
            method: "POST",
        });

        expect(notFound.status).toBe(404);
        expect(await notFound.json()).toEqual(
            errorBody("NOT_FOUND", "Route not found"),
        );
        expect(methodNotAllowed.status).toBe(405);
        expect(await methodNotAllowed.json()).toEqual(
            errorBody("METHOD_NOT_ALLOWED", "Method not allowed"),
        );
        expect(middlewareCalls).toBe(2);
        expect(methodNotAllowed.headers.get("allow")).toBe("GET");
        await kernel.stop();
    });

    it("uses the last X-Forwarded-For address when trustProxy is enabled", async () => {
        Route.get("/ip", async (context) => ({
            format: "json",
            data: { ip: context.ip },
        }));
        const { kernel, baseUrl } = await startKernel({
            config: makeConfig({ trustProxy: true }),
        });

        const response = await fetch(`${baseUrl}/v1/ip`, {
            headers: {
                "x-forwarded-for": "203.0.113.10, 198.51.100.25",
            },
        });

        expect(await response.json()).toEqual({ ip: "198.51.100.25" });
        await kernel.stop();
    });

    it("ignores X-Forwarded-For when trustProxy is disabled", async () => {
        Route.get("/ip", async (context) => ({
            format: "json",
            data: { ip: context.ip },
        }));
        const { kernel, baseUrl } = await startKernel({
            config: makeConfig({ trustProxy: false }),
        });

        const response = await fetch(`${baseUrl}/v1/ip`, {
            headers: {
                "x-forwarded-for": "203.0.113.10, 198.51.100.25",
            },
        });

        expect(await response.json()).toEqual({ ip: "127.0.0.1" });
        await kernel.stop();
    });

    it("falls back to the socket address when a trusted proxy header is absent", async () => {
        Route.get("/ip", async (context) => ({
            format: "json",
            data: { ip: context.ip },
        }));
        const { kernel, baseUrl } = await startKernel({
            config: makeConfig({ trustProxy: true }),
        });

        const response = await fetch(`${baseUrl}/v1/ip`);

        expect(await response.json()).toEqual({ ip: "127.0.0.1" });
        await kernel.stop();
    });

    it("returns 500 with a generic body when the controller throws", async () => {
        Route.get("/failure", async () => {
            throw new Error("secret stack detail");
        });
        const { kernel, baseUrl } = await startKernel();

        const response = await fetch(`${baseUrl}/v1/failure`);
        const body = await response.text();

        expect(response.status).toBe(500);
        expect(JSON.parse(body)).toEqual(
            errorBody("INTERNAL_SERVER_ERROR", "Internal server error"),
        );
        expect(body).not.toContain("secret stack detail");
        await kernel.stop();
    });

    it("returns 500 when RunChain throws", async () => {
        Route.get("/failure", jsonController({ ok: true }));
        const { kernel, baseUrl } = await startKernel({
            runChain: async () => {
                throw new Error("middleware chain failed");
            },
        });

        const response = await fetch(`${baseUrl}/v1/failure`);

        expect(response.status).toBe(500);
        expect(await response.json()).toEqual(
            errorBody("INTERNAL_SERVER_ERROR", "Internal server error"),
        );
        await kernel.stop();
    });

    it("serializes the controller response once and forwards status and headers", async () => {
        let serializeCalls = 0;
        Route.get("/serialized", jsonController({ ok: true }));
        const serialize: ControllerResponseSerializer = async (
            response: ControllerResponse,
        ) => {
            serializeCalls += 1;
            return {
                status: response.status ?? 201,
                headers: {
                    "content-type": "application/json",
                    "x-serializer": "called",
                },
                body: encoder.encode(JSON.stringify(response.data)),
            };
        };
        const { kernel, baseUrl } = await startKernel({ serialize });

        const response = await fetch(`${baseUrl}/v1/serialized`);

        expect(response.status).toBe(201);
        expect(response.headers.get("x-serializer")).toBe("called");
        expect(await response.json()).toEqual({ ok: true });
        expect(serializeCalls).toBe(1);
        await kernel.stop();
    });

    it("returns 500 with a generic body when the serializer throws", async () => {
        Route.get("/serialized", jsonController({ ok: true }));
        const { kernel, baseUrl } = await startKernel({
            serialize: async () => {
                throw new Error("serializer secret");
            },
        });

        const response = await fetch(`${baseUrl}/v1/serialized`);

        expect(response.status).toBe(500);
        expect(await response.json()).toEqual(
            errorBody("INTERNAL_SERVER_ERROR", "Internal server error"),
        );
        await kernel.stop();
    });
});

describe("Kernel response writing", () => {
    it("writes a Uint8Array response body", async () => {
        Route.get("/buffer", jsonController({ ok: true }));
        const { kernel, baseUrl } = await startKernel();

        const response = await fetch(`${baseUrl}/v1/buffer`);

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true });
        await kernel.stop();
    });

    it("writes an AsyncIterable response body in order", async () => {
        Route.get("/stream", jsonController({ ok: true }));
        const stream: AsyncIterable<Uint8Array> = {
            async *[Symbol.asyncIterator]() {
                yield encoder.encode("first-");
                yield encoder.encode("second");
            },
        };
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream, {
                "content-type": "text/plain",
            }),
        });

        const response = await fetch(`${baseUrl}/v1/stream`);

        expect(await response.text()).toBe("first-second");
        await kernel.stop();
    });

    it("ends an empty AsyncIterable response", async () => {
        Route.get("/empty-stream", jsonController({ ok: true }));
        const stream: AsyncIterable<Uint8Array> = {
            async *[Symbol.asyncIterator]() {
                return;
            },
        };
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream, {
                "content-type": "text/plain",
            }),
        });

        const response = await fetch(`${baseUrl}/v1/empty-stream`);

        expect(response.status).toBe(200);
        expect(await response.text()).toBe("");
        await kernel.stop();
    });

    it("waits through backpressure and sends a complete one-megabyte chunk", async () => {
        Route.get("/large-stream", jsonController({ ok: true }));
        const largeChunk = new Uint8Array(1_000_000).fill(65);
        const stream: AsyncIterable<Uint8Array> = {
            async *[Symbol.asyncIterator]() {
                yield largeChunk;
            },
        };
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream, {
                "content-type": "application/octet-stream",
                "content-length": String(largeChunk.byteLength),
            }),
        });

        const response = await fetch(`${baseUrl}/v1/large-stream`);
        const body = new Uint8Array(await response.arrayBuffer());

        expect(body.byteLength).toBe(1_000_000);
        expect(body.every((byte) => byte === 65)).toBe(true);
        await kernel.stop();
    });

    it("does not write a body for HEAD with a Uint8Array", async () => {
        Route.head("/head-buffer", jsonController({ visible: false }));
        const { kernel, baseUrl } = await startKernel();

        const response = await fetch(`${baseUrl}/v1/head-buffer`, {
            method: "HEAD",
        });

        expect(response.status).toBe(200);
        expect(response.body).toBeNull();
        await kernel.stop();
    });

    it("closes a HEAD stream without reading it", async () => {
        let nextCalls = 0;
        let returnCalls = 0;
        const stream: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
                return {
                    next: async () => {
                        nextCalls += 1;
                        return {
                            done: false,
                            value: encoder.encode("must-not-be-read"),
                        };
                    },
                    return: async () => {
                        returnCalls += 1;
                        return { done: true, value: undefined };
                    },
                };
            },
        };
        Route.head("/head-stream", jsonController({ visible: false }));
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream),
        });

        const response = await fetch(`${baseUrl}/v1/head-stream`, {
            method: "HEAD",
        });

        expect(response.body).toBeNull();
        expect(nextCalls).toBe(0);
        expect(returnCalls).toBe(1);
        await kernel.stop();
    });

    it("calls return when the client disconnects before the first stream chunk", async () => {
        let markNextStarted = (): void => {};
        let returnCalls = 0;
        let signalReturned = (): void => {};
        const nextStarted = new Promise<void>((resolve) => {
            markNextStarted = resolve;
        });
        const returned = new Promise<void>((resolve) => {
            signalReturned = resolve;
        });
        const stream: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
                return {
                    next: async () => {
                        markNextStarted();
                        return new Promise<IteratorResult<Uint8Array>>(() => {});
                    },
                    return: async () => {
                        returnCalls += 1;
                        signalReturned();
                        return { done: true, value: undefined };
                    },
                };
            },
        };
        Route.get("/disconnect-before-first", jsonController({ ok: true }));
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream),
        });
        const abortController = new AbortController();
        const pendingResponse = fetch(`${baseUrl}/v1/disconnect-before-first`, {
            signal: abortController.signal,
        }).catch(() => undefined);

        await nextStarted;
        abortController.abort();
        await returned;
        await pendingResponse;

        expect(returnCalls).toBe(1);
        await kernel.stop();
    });

    it("calls return on the source iterator when a client disconnects during backpressure", async () => {
        let returnCalls = 0;
        let signalReturned = (): void => {};
        const returned = new Promise<void>((resolve) => {
            signalReturned = resolve;
        });
        const largeChunk = new Uint8Array(1_000_000).fill(66);
        const stream: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
                return {
                    next: async () => ({
                        done: false,
                        value: largeChunk,
                    }),
                    return: async () => {
                        returnCalls += 1;
                        signalReturned();
                        return { done: true, value: undefined };
                    },
                };
            },
        };
        Route.get("/disconnect-backpressure", jsonController({ ok: true }));
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream),
        });

        const response = await fetch(`${baseUrl}/v1/disconnect-backpressure`);
        await response.body?.cancel();
        await returned;

        expect(returnCalls).toBe(1);
        await kernel.stop();
    });

    it("calls return when the client disconnects during backpressure on a later chunk", async () => {
        let nextCalls = 0;
        let markSecondChunkRequested = (): void => {};
        let releaseSecondChunk = (): void => {};
        let signalReturned = (): void => {};
        const secondChunkRequested = new Promise<void>((resolve) => {
            markSecondChunkRequested = resolve;
        });
        const secondChunkGate = new Promise<void>((resolve) => {
            releaseSecondChunk = resolve;
        });
        const returned = new Promise<void>((resolve) => {
            signalReturned = resolve;
        });
        const largeChunk = new Uint8Array(1_000_000).fill(67);
        const stream: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
                return {
                    next: async (): Promise<IteratorResult<Uint8Array>> => {
                        nextCalls += 1;

                        if (nextCalls === 1) {
                            return { done: false, value: encoder.encode("first") };
                        }

                        markSecondChunkRequested();
                        await secondChunkGate;
                        return { done: false, value: largeChunk };
                    },
                    return: async () => {
                        signalReturned();
                        return { done: true, value: undefined };
                    },
                };
            },
        };
        Route.get("/disconnect-later-chunk", jsonController({ ok: true }));
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream),
        });

        const response = await fetch(`${baseUrl}/v1/disconnect-later-chunk`);
        await secondChunkRequested;
        releaseSecondChunk();
        await new Promise<void>((resolve) => setImmediate(resolve));
        await response.body?.cancel();
        await returned;

        expect(nextCalls).toBeGreaterThanOrEqual(2);
        await kernel.stop();
    });

    it("calls return when the client disconnects while the next chunk is pending", async () => {
        let returnCalls = 0;
        let signalReturned = (): void => {};
        const returned = new Promise<void>((resolve) => {
            signalReturned = resolve;
        });
        let first = true;
        const stream: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
                return {
                    next: async () => {
                        if (first) {
                            first = false;
                            return {
                                done: false,
                                value: encoder.encode("first"),
                            };
                        }

                        return new Promise<IteratorResult<Uint8Array>>(() => {});
                    },
                    return: async () => {
                        returnCalls += 1;
                        signalReturned();
                        return { done: true, value: undefined };
                    },
                };
            },
        };
        Route.get("/disconnect-pending", jsonController({ ok: true }));
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream),
        });

        const response = await fetch(`${baseUrl}/v1/disconnect-pending`);
        await response.body?.cancel();
        await returned;

        expect(returnCalls).toBe(1);
        await kernel.stop();
    });

    it("returns 500 when a stream fails before sending headers", async () => {
        const stream: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
                return {
                    next: async (): Promise<IteratorResult<Uint8Array>> => {
                        throw new Error("failure before headers");
                    },
                    return: async () => ({ done: true, value: undefined }),
                };
            },
        };
        Route.get("/stream-before-headers", jsonController({ ok: true }));
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream),
        });

        const response = await fetch(`${baseUrl}/v1/stream-before-headers`);

        expect(response.status).toBe(500);
        expect(await response.json()).toEqual(
            errorBody("INTERNAL_SERVER_ERROR", "Internal server error"),
        );
        await kernel.stop();
    });

    it("destroys the socket when a stream fails after sending headers", async () => {
        let nextCalls = 0;
        let markSecondNext = (): void => {};
        let releaseFailure = (): void => {};
        const secondNextStarted = new Promise<void>((resolve) => {
            markSecondNext = resolve;
        });
        const failureGate = new Promise<void>((resolve) => {
            releaseFailure = resolve;
        });
        const stream: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
                return {
                    next: async (): Promise<IteratorResult<Uint8Array>> => {
                        nextCalls += 1;

                        if (nextCalls === 1) {
                            return {
                                done: false,
                                value: encoder.encode("partial"),
                            };
                        }

                        markSecondNext();
                        await failureGate;
                        throw new Error("failure after headers");
                    },
                    return: async () => ({ done: true, value: undefined }),
                };
            },
        };
        Route.get("/stream-after-headers", jsonController({ ok: true }));
        const { kernel, baseUrl } = await startKernel({
            serialize: frameworkStream(stream, {
                "content-type": "text/plain",
                "content-length": "100",
            }),
        });

        const responsePromise = fetch(`${baseUrl}/v1/stream-after-headers`);
        await secondNextStarted;
        const response = await responsePromise;
        releaseFailure();

        await expect(response.text()).rejects.toThrow();
        await kernel.stop();
    });
});

describe("Kernel stream cleanup failures", () => {
    it("keeps serving when the source iterator fails to close after a disconnect", async () => {
        let first = true;
        let signalReturnCalled = (): void => {};
        const returnCalled = new Promise<void>((resolve) => {
            signalReturnCalled = resolve;
        });
        const stream: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]() {
                return {
                    next: async (): Promise<IteratorResult<Uint8Array>> => {
                        if (first) {
                            first = false;
                            return { done: false, value: encoder.encode("first") };
                        }

                        return new Promise<IteratorResult<Uint8Array>>(() => {});
                    },
                    return: async (): Promise<IteratorResult<Uint8Array>> => {
                        signalReturnCalled();
                        throw new Error("close failed");
                    },
                };
            },
        };
        Route.get("/broken-close", jsonController({ ok: true }));
        Route.get("/still-alive", jsonController({ alive: true }));
        let streamServed = false;
        const { kernel, baseUrl } = await startKernel({
            serialize: async (response) => {
                if (streamServed) {
                    return defaultSerializer(response);
                }

                streamServed = true;
                return frameworkStream(stream)(response);
            },
        });

        const response = await fetch(`${baseUrl}/v1/broken-close`);
        await response.body?.cancel();
        await returnCalled;

        const next = await fetch(`${baseUrl}/v1/still-alive`);

        expect(await next.json()).toEqual({ alive: true });
        await kernel.stop();
    });
});