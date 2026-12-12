import { Buffer } from "node:buffer";
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

import { validateFrameworkConfig } from "./config.js";
import { Route } from "./router.js";
import type {
    ControllerResponseSerializer,
    ErrorBody,
    FrameworkConfig,
    FrameworkResponse,
    HttpMethod,
    Middleware,
    Next,
    RequestContext,
    RunChain,
} from "./types.js";

export interface KernelAddress {
    readonly host: string;
    readonly port: number;
}

export interface KernelOptions {
    readonly config: unknown;
    readonly middleware?: readonly Middleware[];
    /** En-têtes posés sur toutes les réponses (sécurité). */
    readonly defaultHeaders?: Readonly<Record<string, string>>;
    readonly runChain: RunChain;
    readonly serialize: ControllerResponseSerializer;
    readonly onBoot?: () => Promise<void>;
    readonly onShutdown?: () => Promise<void>;
}

export interface Kernel {
    boot(): Promise<void>;
    start(): Promise<KernelAddress>;
    stop(): Promise<void>;
}

const HTTP_METHODS: ReadonlySet<string> = new Set<HttpMethod>([
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "HEAD",
    "OPTIONS",
]);

const INTERNAL_SERVER_ERROR = {
    status: 500,
    code: "INTERNAL_SERVER_ERROR",
    message: "Internal server error",
};

interface ParsedRequestTarget {
    readonly url: URL;
    readonly query: URLSearchParams;
}

type RequestOutcome =
    | {
    readonly type: "bad_request";
}
    | {
    readonly type: "resolved";
    readonly resolution: ReturnType<typeof Route.resolve>;
};

function isHttpMethod(method: string): method is HttpMethod {
    return HTTP_METHODS.has(method);
}

function parseRequestTarget(target: string): ParsedRequestTarget {
    const [rawPath = "/", rawQuery = ""] = target.split(/\?(.*)/s, 2);
    const url = new URL(`http://localhost${rawPath}`);

    return {
        url,
        query: new URLSearchParams(rawQuery),
    };
}

function resolveRequestOutcome(
    method: HttpMethod,
    pathname: string,
): RequestOutcome {
    let decodedPath: string;

    try {
        decodedPath = decodeURIComponent(pathname);
    } catch {
        return { type: "bad_request" };
    }

    if (decodedPath.includes("\0")) {
        return { type: "bad_request" };
    }

    return {
        type: "resolved",
        resolution: Route.resolve(method, pathname),
    };
}

function normalizeHeaders(
    request: IncomingMessage,
): Readonly<Record<string, string>> {
    const headers: Record<string, string> = {};

    for (const [name, value] of Object.entries(request.headers)) {
        headers[name] = String(value);
    }

    return headers;
}

/**
 * Détermine l'adresse IP du client.
 * Exportée pour tester le cas d'un socket sans adresse.
 */
export function resolveClientIp(
    socketAddress: string | undefined,
    headers: Readonly<Record<string, string>>,
    trustProxy: boolean,
): string {
    const remoteAddress = socketAddress ?? "";
    const lastForwardedAddress = headers["x-forwarded-for"]
        ?.split(",")
        .map((address) => address.trim())
        .filter((address) => address.length > 0)
        .at(-1);

    return trustProxy
        ? lastForwardedAddress ?? remoteAddress
        : remoteAddress;
}

function createErrorResponse(
    status: number,
    code: string,
    message: string,
    headers: Readonly<Record<string, string>> = {},
): FrameworkResponse {
    const body: ErrorBody = {
        error: {
            code,
            message,
            details: [],
        },
    };
    const bytes = Buffer.from(JSON.stringify(body), "utf8");

    return {
        status,
        headers: {
            "content-type": "application/json; charset=utf-8",
            "content-length": String(bytes.byteLength),
            ...headers,
        },
        body: bytes,
    };
}

function createInternalServerError(): FrameworkResponse {
    return createErrorResponse(
        INTERNAL_SERVER_ERROR.status,
        INTERNAL_SERVER_ERROR.code,
        INTERNAL_SERVER_ERROR.message,
    );
}

function applyResponseHeaders(
    outgoing: ServerResponse,
    response: FrameworkResponse,
): void {
    outgoing.statusCode = response.status;

    for (const [name, value] of Object.entries(response.headers)) {
        outgoing.setHeader(name, value);
    }
}

async function closeAsyncIterator(
    iterator: AsyncIterator<Uint8Array>,
): Promise<void> {
    await iterator.return?.();
}

function waitForDrainOrClose(
    outgoing: ServerResponse,
): Promise<boolean> {
    return new Promise((resolve) => {
        const cleanup = (): void => {
            outgoing.off("drain", onDrain);
            outgoing.off("close", onClose);
        };

        const onDrain = (): void => {
            cleanup();
            resolve(true);
        };

        const onClose = (): void => {
            cleanup();
            resolve(false);
        };

        outgoing.once("drain", onDrain);
        outgoing.once("close", onClose);
    });
}

async function writeChunk(
    outgoing: ServerResponse,
    chunk: Uint8Array,
): Promise<boolean> {
    const canContinue = outgoing.write(Buffer.from(chunk));

    if (canContinue) {
        return true;
    }

    return waitForDrainOrClose(outgoing);
}

async function writeAsyncIterable(
    outgoing: ServerResponse,
    response: FrameworkResponse,
    iterator: AsyncIterator<Uint8Array>,
): Promise<void> {
    let clientDisconnected = false;
    const {
        promise: clientClosed,
        resolve: resolveClientClosed,
    } = Promise.withResolvers<void>();
    const onClose = (): void => {
        clientDisconnected = true;
        resolveClientClosed();
        void closeAsyncIterator(iterator).catch(() => {});
    };

    const closedResult: IteratorReturnResult<undefined> = {
        done: true,
        value: undefined,
    };

    const readNext = (): Promise<IteratorResult<Uint8Array>> => Promise.race([
        iterator.next(),
        clientClosed.then(() => closedResult),
    ]);

    outgoing.once("close", onClose);

    try {
        let result = await readNext();

        if (clientDisconnected) {
            return;
        }

        applyResponseHeaders(outgoing, response);

        while (!result.done) {
            const written = await writeChunk(outgoing, result.value);

            if (!written) {
                return;
            }

            result = await readNext();

            if (clientDisconnected) {
                return;
            }
        }

        outgoing.end();
    } finally {
        outgoing.off("close", onClose);
    }
}

async function writeFrameworkResponse(
    outgoing: ServerResponse,
    response: FrameworkResponse,
    isHeadRequest: boolean,
): Promise<void> {
    if (response.body instanceof Uint8Array) {
        applyResponseHeaders(outgoing, response);
        outgoing.end(isHeadRequest ? undefined : Buffer.from(response.body));
        return;
    }

    const iterator = response.body[Symbol.asyncIterator]();

    if (isHeadRequest) {
        await closeAsyncIterator(iterator);
        applyResponseHeaders(outgoing, response);
        outgoing.end();
        return;
    }

    await writeAsyncIterable(outgoing, response, iterator);
}

async function sendResponseSafely(
    outgoing: ServerResponse,
    response: FrameworkResponse,
    isHeadRequest: boolean,
): Promise<void> {
    try {
        await writeFrameworkResponse(outgoing, response, isHeadRequest);
    } catch {
        if (outgoing.headersSent || outgoing.destroyed) {
            outgoing.destroy();
            return;
        }

        await writeFrameworkResponse(
            outgoing,
            createInternalServerError(),
            isHeadRequest,
        );
    }
}

async function handleRequest(
    request: IncomingMessage,
    outgoing: ServerResponse,
    config: FrameworkConfig,
    middleware: readonly Middleware[],
    runChain: RunChain,
    serialize: ControllerResponseSerializer,
): Promise<void> {
    // Toujours défini pour une requête reçue par un serveur node:http.
    const requestMethod = String(request.method);
    const isHeadRequest = requestMethod === "HEAD";
    let response: FrameworkResponse;

    try {
        if (!isHttpMethod(requestMethod)) {
            response = createErrorResponse(
                501,
                "NOT_IMPLEMENTED",
                "Method not implemented",
            );
        } else {
            const target = parseRequestTarget(String(request.url));
            const outcome = resolveRequestOutcome(
                requestMethod,
                target.url.pathname,
            );
            const headers = normalizeHeaders(request);
            const matched = outcome.type === "resolved"
            && outcome.resolution.type === "matched"
                ? outcome.resolution
                : undefined;
            const context: RequestContext = {
                method: requestMethod,
                url: target.url,
                headers,
                params: matched?.params ?? {},
                query: target.query,
                ip: resolveClientIp(
                    request.socket.remoteAddress,
                    headers,
                    config.server.trustProxy,
                ),
                routeName: matched?.route.name,
                version: matched?.route.version,
                body: request,
            };

            const routeMiddleware = matched?.route.middleware ?? [];
            const chain: readonly Middleware[] = [
                ...middleware,
                ...routeMiddleware,
            ];

            const final: Next = async (finalContext) => {
                if (outcome.type === "bad_request") {
                    return createErrorResponse(
                        400,
                        "BAD_REQUEST",
                        "Bad request",
                    );
                }

                switch (outcome.resolution.type) {
                    case "matched": {
                        const controllerResponse = await outcome.resolution.route.controller(
                            finalContext,
                        );
                        return serialize(controllerResponse);
                    }
                    case "not_found":
                        return createErrorResponse(
                            404,
                            "NOT_FOUND",
                            "Route not found",
                        );
                    case "method_not_allowed":
                        return createErrorResponse(
                            405,
                            "METHOD_NOT_ALLOWED",
                            "Method not allowed",
                            { allow: outcome.resolution.allow.join(", ") },
                        );
                }
            };

            response = await runChain(chain, context, final);
        }
    } catch {
        response = createInternalServerError();
    }

    await sendResponseSafely(outgoing, response, isHeadRequest);
}

/**
 * Convertit l'adresse retournée par Node en adresse TCP du Kernel.
 * Export interne au module pour tester les cas non TCP et non disponibles.
 */
export function toKernelAddress(
    address: AddressInfo | string | null,
): KernelAddress {
    if (address === null) {
        throw new Error("HTTP server is not listening");
    }

    if (typeof address === "string") {
        throw new Error("HTTP server did not expose a TCP address");
    }

    return {
        host: address.address,
        port: address.port,
    };
}

function closeServer(
    server: Server,
    shutdownTimeoutMs: number,
): Promise<void> {
    const closed = new Promise<void>((resolve) => {
        server.close(() => resolve());
    });

    server.closeIdleConnections();

    const timeout = setTimeout(() => {
        server.closeAllConnections();
    }, shutdownTimeoutMs);

    return closed.finally(() => {
        clearTimeout(timeout);
    });
}

interface ActiveServer {
    readonly server: Server;
    readonly config: FrameworkConfig;
    listening: boolean;
}

type BootState =
    | { readonly type: "new" }
    | { readonly type: "failed" }
    | { readonly type: "booted"; readonly config: FrameworkConfig };

export function createKernel(options: KernelOptions): Kernel {
    let bootState: BootState = { type: "new" };
    let activeServer: ActiveServer | undefined;
    let stopped = false;
    let stopPromise: Promise<void> | undefined;

    const handleSignal = (): void => {
        void stop().catch(() => {
            process.exitCode = 1;
        });
    };

    async function boot(): Promise<void> {
        if (bootState.type !== "new") {
            throw new Error("Kernel has already attempted to boot");
        }

        bootState = { type: "failed" };

        const candidate = options.config;
        validateFrameworkConfig(candidate);

        Route.finalize(candidate.routing.defaultVersion);
        await options.onBoot?.();
        bootState = { type: "booted", config: candidate };
    }

    async function start(): Promise<KernelAddress> {
        if (bootState.type !== "booted") {
            throw new Error("Kernel must be booted before start()");
        }

        if (activeServer?.listening) {
            throw new Error("Kernel is already started");
        }

        if (stopped) {
            throw new Error("Kernel is already stopped");
        }

        const selectedConfig = bootState.config;
        const globalMiddleware = options.middleware ?? [];
        const server = createServer((request, outgoing) => {
            // Posés avant tout traitement : présents même sur les erreurs.
            for (const [name, value] of Object.entries(options.defaultHeaders ?? {})) {
                outgoing.setHeader(name, value);
            }

            void handleRequest(
                request,
                outgoing,
                selectedConfig,
                globalMiddleware,
                options.runChain,
                options.serialize,
            );
        });

        const selectedServer: ActiveServer = {
            server,
            config: selectedConfig,
            listening: false,
        };
        activeServer = selectedServer;

        await new Promise<void>((resolve, reject) => {
            const onListening = (): void => {
                server.off("error", onError);
                resolve();
            };

            const onError = (error: Error): void => {
                server.off("listening", onListening);
                server.off("error", onError);
                reject(error);
            };

            server.once("error", onError);
            server.once("listening", onListening);
            server.listen({
                host: selectedConfig.server.host,
                port: selectedConfig.server.port,
            });
        });

        selectedServer.listening = true;
        const address = toKernelAddress(server.address());

        process.on("SIGTERM", handleSignal);
        process.on("SIGINT", handleSignal);

        return address;
    }

    async function performStop(): Promise<void> {
        try {
            const currentServer = activeServer;

            if (currentServer?.listening) {
                await closeServer(
                    currentServer.server,
                    currentServer.config.server.shutdownTimeoutMs,
                );
                currentServer.listening = false;
            }
        } finally {
            try {
                await options.onShutdown?.();
            } finally {
                process.removeListener("SIGTERM", handleSignal);
                process.removeListener("SIGINT", handleSignal);
            }
        }
    }

    function stop(): Promise<void> {
        if (stopped) {
            return Promise.resolve();
        }

        if (stopPromise !== undefined) {
            return stopPromise;
        }

        if (bootState.type !== "booted") {
            return Promise.resolve();
        }

        stopPromise = performStop().finally(() => {
            stopped = true;
        });

        return stopPromise;
    }

    return {
        boot,
        start,
        stop,
    };
}