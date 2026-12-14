import { Buffer } from "node:buffer";

import {
    createAuth,
    Router,
    serialize,
} from "@carnet/framework";
import type {
    Controller,
    FrameworkResponse,
    Middleware,
    RequestContext,
    Uploads,
} from "@carnet/framework";
import { describe, expect, it, vi } from "vitest";

import { registerApplicationRoutes } from "./routes.js";
import { createRequestMetrics } from "./request-metrics.js";
import type {
    Account,
    AccountCredentials,
    ApiStore,
    Comment,
    CommentAccess,
    Journey,
    Stage,
} from "./store.js";

const authConfig = {
    jwt: {
        secret: "test-secret-with-at-least-thirty-two-characters",
        expiresInSeconds: 3600,
    },
    bcrypt: { cost: 4 },
};

const databaseConfig = {
    id: "123e4567-e89b-42d3-a456-426614174000",
    email: "user@example.test",
    displayName: "A User",
    passwordHash: "$2b$04$abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ123",
    role: "user",
    createdAt: "2026-01-01T00:00:00.000Z",
    avatarFileName: null,
} satisfies AccountCredentials;

const sampleJourney: Journey = {
    id: "123e4567-e89b-42d3-a456-426614174001",
    ownerId: databaseConfig.id,
    title: "Test journey",
    summary: "A test summary",
    tags: ["test"],
    coverFileName: null,
    visibility: "private",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    author: {
        id: databaseConfig.id,
        displayName: databaseConfig.displayName,
        avatarFileName: null,
    },
    stageCount: 1,
    commentCount: 1,
};

const sampleStage: Stage = {
    id: "123e4567-e89b-42d3-a456-426614174002",
    journeyId: sampleJourney.id,
    title: "A stop",
    description: null,
    location: null,
    visitedOn: null,
    photoFileName: null,
    position: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    author: {
        id: databaseConfig.id,
        displayName: databaseConfig.displayName,
        avatarFileName: null,
    },
};

const sampleComment: Comment = {
    id: "123e4567-e89b-42d3-a456-426614174003",
    journeyId: sampleJourney.id,
    authorId: databaseConfig.id,
    authorName: "A User",
    body: "A note",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
};

function fakeStore(overrides: Partial<ApiStore> = {}): ApiStore {
    const emptyPage = {
        data: [],
        meta: { page: 1, perPage: 20, total: 0, totalPages: 0 },
    };

    return {
        findAccountByEmail: async () => undefined,
        findAccountById: async () => undefined,
        createAccount: async (input) => ({
            ...databaseConfig,
            email: input.email,
            displayName: input.displayName,
            passwordHash: input.passwordHash,
        }),
        updateAccount: async (): Promise<Account | undefined> => undefined,
        updateAccountAvatar: async (): Promise<Account | undefined> =>
            undefined,
        createJourney: async () => sampleJourney,
        listJourneys: async () => emptyPage,
        findJourney: async () => undefined,
        updateJourney: async (): Promise<Journey | undefined> => undefined,
        updateJourneyCover: async (): Promise<Journey | undefined> =>
            undefined,
        deleteJourney: async () => false,
        listStages: async () => emptyPage,
        getJourneyStages: async () => [sampleStage],
        createStage: async () => sampleStage,
        findStage: async (): Promise<Stage | undefined> => undefined,
        updateStagePhoto: async (): Promise<Stage | undefined> =>
            undefined,
        updateStage: async (): Promise<Stage | undefined> => undefined,
        deleteStage: async () => false,
        listComments: async () => emptyPage,
        getJourneyComments: async () => [sampleComment],
        createComment: async () => sampleComment,
        findComment: async (): Promise<CommentAccess | undefined> => undefined,
        updateComment: async (): Promise<Comment | undefined> => undefined,
        deleteComment: async () => false,
        getMetrics: async () => ({
            accounts: 1,
            journeys: 1,
            stages: 1,
            comments: 1,
        }),
        toPublicAccount: (account) => ({
            id: account.id,
            email: account.email,
            displayName: account.displayName,
            role: account.role,
            createdAt: account.createdAt,
            avatarFileName: account.avatarFileName,
        }),
        ...overrides,
    };
}

function createTestRouter(store = fakeStore()): {
    readonly auth: ReturnType<typeof createAuth>;
    readonly router: Router;
    readonly requestMetrics: ReturnType<typeof createRequestMetrics>;
} {
    const router = new Router();
    const auth = createAuth(authConfig);
    const requestMetrics = createRequestMetrics();
    const uploads: Uploads = {
        init: async () => {},
        save: async () => ({
            format: "json",
            status: 415,
            data: { error: { code: "UNSUPPORTED_MEDIA_TYPE" } },
        }),
        serve: async () => ({
            status: 404,
            headers: {},
            body: new Uint8Array(),
        }),
    };

    registerApplicationRoutes(router, {
        auth,
        store,
        uploads,
        requestMetrics,
    });
    router.finalize("v1");

    return { auth, router, requestMetrics };
}

function contextFor(
    method: RequestContext["method"],
    path: string,
    params: Readonly<Record<string, string>>,
    version: RequestContext["version"],
    body: AsyncIterable<Uint8Array> = (async function* () {})(),
): RequestContext {
    const url = new URL(`http://localhost${path}`);

    return {
        method,
        url,
        headers: {},
        params,
        query: url.searchParams,
        ip: "127.0.0.1",
        routeName: undefined,
        version,
        body,
    };
}

function objectValue(value: unknown): Record<string, unknown> {
    if (typeof value !== "object" || value === null) {
        throw new Error("Expected an object");
    }

    const record: Record<string, unknown> = {};

    for (const [key, entry] of Object.entries(value)) {
        record[key] = entry;
    }

    return record;
}

function arrayValue(value: unknown): readonly unknown[] {
    if (!Array.isArray(value)) {
        throw new Error("Expected an array");
    }

    return value;
}

async function authenticatedJson(
    auth: ReturnType<typeof createAuth>,
    controller: Controller,
    authenticate: Middleware,
    context: RequestContext,
): Promise<Record<string, unknown>> {
    const token = auth.signToken({
        sub: databaseConfig.id,
        role: "user",
    });
    const response = await authenticate({
        ...context,
        headers: { authorization: `Bearer ${token}` },
    }, async (authenticated) =>
        serialize(await controller(authenticated))
    );

    if (!(response.body instanceof Uint8Array)) {
        throw new Error("Expected a JSON response body");
    }

    return objectValue(JSON.parse(
        Buffer.from(response.body).toString("utf8"),
    ));
}

describe("application routes", () => {
    it("registers both API versions and exposes files and metrics", () => {
        const { router } = createTestRouter();

        expect(router.resolve("POST", "/v1/auth/register").type)
            .toBe("matched");
        expect(router.resolve("POST", "/v2/auth/register").type)
            .toBe("matched");
        expect(router.resolve(
            "GET",
            "/v1/journeys/123e4567-e89b-42d3-a456-426614174000/summary",
        ).type).toBe("not_found");
        expect(router.resolve(
            "GET",
            "/v2/journeys/123e4567-e89b-42d3-a456-426614174000/summary",
        ).type).toBe("not_found");
        expect(router.resolve("GET", "/metrics").type).toBe("matched");
        expect(router.resolve("GET", "/files/123e4567-e89b-42d3-a456-426614174000.png").type)
            .toBe("matched");
        expect(router.resolve("HEAD", "/files/123e4567-e89b-42d3-a456-426614174000.png").type)
            .toBe("matched");
        expect(router.resolve(
            "POST",
            `/v1/journeys/${sampleJourney.id}/comments`,
        ).type).toBe("matched");
        expect(router.resolve(
            "POST",
            `/v1/journeys/${sampleJourney.id}/stages/${sampleStage.id}/comments`,
        ).type).toBe("not_found");
    });

    it("includes HTTP request counters in /metrics", async () => {
        const { router, requestMetrics } = createTestRouter();
        const rateLimited: FrameworkResponse = {
            status: 429,
            headers: {},
            body: new Uint8Array(),
        };

        await requestMetrics.middleware(
            contextFor("GET", "/health", {}, undefined),
            async () => rateLimited,
        );

        const resolution = router.resolve("GET", "/metrics");

        if (resolution.type !== "matched") {
            throw new Error("Expected the metrics route to match");
        }

        const response = await resolution.route.controller(contextFor(
            "GET",
            "/metrics",
            resolution.params,
            resolution.route.version,
        ));
        const data = objectValue(response.data);

        expect(data["accounts"]).toBe(1);
        expect(data["requestCount"]).toBe(1);
        expect(data["tooManyRequests"]).toBe(1);
        expect(data["averageDurationMs"]).toEqual(expect.any(Number));
    });

    it("returns field-level validation errors before touching persistence", async () => {
        const { router } = createTestRouter();
        const resolution = router.resolve("POST", "/v1/auth/register");

        if (resolution.type !== "matched") {
            throw new Error("Expected the registration route to match");
        }

        const body = Buffer.from(JSON.stringify({
            email: "not-an-email",
            displayName: "",
            password: "short",
        }));
        const context = contextFor(
            "POST",
            "/v1/auth/register",
            resolution.params,
            resolution.route.version,
            (async function* () {
                yield body;
            })(),
        );
        const response = await resolution.route.controller(context);
        if (
            typeof response.data !== "object"
            || response.data === null
            || !("error" in response.data)
            || typeof response.data.error !== "object"
            || response.data.error === null
            || !("details" in response.data.error)
            || !Array.isArray(response.data.error.details)
        ) {
            throw new Error("Expected validation details in the response");
        }

        expect(response.status).toBe(422);
        expect(response.data.error.details.map((issue) => {
            if (
                typeof issue !== "object"
                || issue === null
                || !("field" in issue)
            ) {
                throw new Error("Expected a field validation issue");
            }

            return issue.field;
        })).toEqual([
            "email",
            "displayName",
            "password",
        ]);
    });

    it("normalizes registration emails and returns no password hash", async () => {
        let storedPasswordHash = "";
        const store = fakeStore({
            createAccount: async (input) => {
                storedPasswordHash = input.passwordHash;

                return {
                    ...databaseConfig,
                    email: input.email,
                    displayName: input.displayName,
                    passwordHash: input.passwordHash,
                };
            },
        });
        const { router } = createTestRouter(store);
        const resolution = router.resolve("POST", "/v1/auth/register");

        if (resolution.type !== "matched") {
            throw new Error("Expected the registration route to match");
        }

        const body = Buffer.from(JSON.stringify({
            email: " USER@example.test ",
            displayName: "A User",
            password: "a secure password",
        }));
        const context = contextFor(
            "POST",
            "/v1/auth/register",
            resolution.params,
            resolution.route.version,
            (async function* () {
                yield body;
            })(),
        );
        const response = await resolution.route.controller(context);
        if (
            typeof response.data !== "object"
            || response.data === null
            || !("data" in response.data)
            || typeof response.data.data !== "object"
            || response.data.data === null
            || !("account" in response.data.data)
            || typeof response.data.data.account !== "object"
            || response.data.data.account === null
        ) {
            throw new Error("Expected an account in the registration response");
        }

        const account = response.data.data.account;

        expect(response.status).toBe(201);
        expect("email" in account ? account.email : undefined)
            .toBe("user@example.test");
        expect(account).not.toHaveProperty("passwordHash");
        expect(storedPasswordHash).toMatch(/^\$2[aby]\$/);
    });

    it("performs password hashing for a login with an unknown account", async () => {
        const { auth, router } = createTestRouter();
        const hashPassword = vi.spyOn(auth, "hashPassword");
        const resolution = router.resolve("POST", "/v1/auth/login");

        if (resolution.type !== "matched") {
            throw new Error("Expected the login route to match");
        }

        const body = Buffer.from(JSON.stringify({
            email: "missing@example.test",
            password: "a valid password",
        }));
        const response = await resolution.route.controller(contextFor(
            "POST",
            "/v1/auth/login",
            resolution.params,
            resolution.route.version,
            (async function* () {
                yield body;
            })(),
        ));

        expect(response.status).toBe(401);
        expect(hashPassword).toHaveBeenCalledWith("a valid password");
    });

    it("protects journey routes with bearer authentication", async () => {
        const { router } = createTestRouter();
        const resolution = router.resolve("GET", "/v1/journeys");

        if (resolution.type !== "matched") {
            throw new Error("Expected the journeys route to match");
        }

        const middleware = resolution.route.middleware[0];

        if (middleware === undefined) {
            throw new Error("Expected authentication middleware");
        }

        const context = contextFor(
            "GET",
            "/v1/journeys",
            resolution.params,
            resolution.route.version,
        );
        const response = await middleware(context, async () => {
            const bytes = Buffer.from("{}");
            const success: FrameworkResponse = {
                status: 200,
                headers: { "content-type": "application/json" },
                body: bytes,
            };
            return success;
        });

        expect(response.status).toBe(401);
    });

    it("hides private journeys from other authenticated users", async () => {
        const otherUserId = "123e4567-e89b-42d3-a456-426614174099";
        const { auth, router } = createTestRouter(fakeStore({
            findJourney: async () => ({
                ...sampleJourney,
                ownerId: otherUserId,
            }),
        }));
        const resolution = router.resolve(
            "GET",
            `/v1/journeys/${sampleJourney.id}`,
        );

        if (resolution.type !== "matched") {
            throw new Error("Expected the journey route to match");
        }

        const middleware = resolution.route.middleware[0];

        if (middleware === undefined) {
            throw new Error("Expected authentication middleware");
        }

        const context = {
            ...contextFor(
                "GET",
                `/v1/journeys/${sampleJourney.id}`,
                resolution.params,
                resolution.route.version,
            ),
            headers: {
                authorization: `Bearer ${auth.signToken({
                    sub: databaseConfig.id,
                    role: "user",
                })}`,
            },
        };
        const response = await middleware(context, async (authenticated) =>
            serialize(await resolution.route.controller(authenticated))
        );

        expect(response.status).toBe(404);
    });

    it("clamps perPage and returns reduced v1 versus detailed v2 journeys", async () => {
        const requestedPageSizes: number[] = [];
        const store = fakeStore({
            listJourneys: async (_userId, filters) => {
                requestedPageSizes.push(filters.perPage);

                return {
                    data: [sampleJourney],
                    meta: {
                        page: filters.page,
                        perPage: filters.perPage,
                        total: 1,
                        totalPages: 1,
                    },
                };
            },
        });
        const { auth, router } = createTestRouter(store);
        const v1Route = router.resolve("GET", "/v1/journeys");
        const v2Route = router.resolve("GET", "/v2/journeys");

        if (v1Route.type !== "matched" || v2Route.type !== "matched") {
            throw new Error("Expected both journey list routes to match");
        }

        const v1Authenticate = v1Route.route.middleware[0];
        const v2Authenticate = v2Route.route.middleware[0];

        if (v1Authenticate === undefined || v2Authenticate === undefined) {
            throw new Error("Expected authentication middleware");
        }

        const v1Response = await authenticatedJson(
            auth,
            v1Route.route.controller,
            v1Authenticate,
            contextFor(
                "GET",
                "/v1/journeys?perPage=1000",
                v1Route.params,
                v1Route.route.version,
            ),
        );
        const v2Response = await authenticatedJson(
            auth,
            v2Route.route.controller,
            v2Authenticate,
            contextFor(
                "GET",
                "/v2/journeys?perPage=1000",
                v2Route.params,
                v2Route.route.version,
            ),
        );
        const v1Item = objectValue(arrayValue(v1Response["data"])[0]);
        const v2Item = objectValue(arrayValue(v2Response["data"])[0]);
        const v2Author = objectValue(v2Item["author"]);

        expect(requestedPageSizes).toEqual([100, 100]);
        expect(Object.keys(v1Item).sort()).toEqual([
            "createdAt",
            "id",
            "stageCount",
            "summary",
            "title",
        ]);
        expect(v2Item["coverUrl"]).toBeNull();
        expect(v2Item["tags"]).toEqual(["test"]);
        expect(v2Author["displayName"]).toBe("A User");
    });

    it("returns stages and comments together in a v2 journey detail", async () => {
        const { auth, router } = createTestRouter(fakeStore({
            findJourney: async () => sampleJourney,
            getJourneyStages: async () => [sampleStage],
            getJourneyComments: async () => [sampleComment],
        }));
        const resolution = router.resolve(
            "GET",
            `/v2/journeys/${sampleJourney.id}`,
        );

        if (resolution.type !== "matched") {
            throw new Error("Expected the v2 journey detail route to match");
        }

        const authenticate = resolution.route.middleware[0];

        if (authenticate === undefined) {
            throw new Error("Expected authentication middleware");
        }

        const response = await authenticatedJson(
            auth,
            resolution.route.controller,
            authenticate,
            contextFor(
                "GET",
                `/v2/journeys/${sampleJourney.id}`,
                resolution.params,
                resolution.route.version,
            ),
        );
        const data = objectValue(response["data"]);

        expect(arrayValue(data["stages"])).toHaveLength(1);
        expect(arrayValue(data["comments"])).toHaveLength(1);
    });
});
