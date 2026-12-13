import { Buffer } from "node:buffer";

import {
    createAuth,
    Router,
    serialize,
} from "@carnet/framework";
import type {
    FrameworkResponse,
    RequestContext,
} from "@carnet/framework";
import { describe, expect, it } from "vitest";

import { registerApplicationRoutes } from "./routes.js";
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
} satisfies AccountCredentials;

const sampleJourney: Journey = {
    id: "123e4567-e89b-42d3-a456-426614174001",
    ownerId: databaseConfig.id,
    title: "Test journey",
    description: null,
    visibility: "private",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
};

const sampleStage: Stage = {
    id: "123e4567-e89b-42d3-a456-426614174002",
    journeyId: sampleJourney.id,
    title: "A stop",
    description: null,
    location: null,
    visitedOn: null,
    position: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
};

const sampleComment: Comment = {
    id: "123e4567-e89b-42d3-a456-426614174003",
    stageId: sampleStage.id,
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
        createJourney: async () => sampleJourney,
        listJourneys: async () => emptyPage,
        findJourney: async () => undefined,
        updateJourney: async (): Promise<Journey | undefined> => undefined,
        deleteJourney: async () => false,
        listStages: async () => emptyPage,
        createStage: async () => sampleStage,
        findStage: async (): Promise<Stage | undefined> => undefined,
        updateStage: async (): Promise<Stage | undefined> => undefined,
        deleteStage: async () => false,
        listComments: async () => emptyPage,
        createComment: async () => sampleComment,
        findComment: async (): Promise<CommentAccess | undefined> => undefined,
        updateComment: async (): Promise<Comment | undefined> => undefined,
        deleteComment: async () => false,
        countStages: async () => 0,
        countJourneyComments: async () => 0,
        toPublicAccount: (account) => ({
            id: account.id,
            email: account.email,
            displayName: account.displayName,
            role: account.role,
            createdAt: account.createdAt,
        }),
        ...overrides,
    };
}

function createTestRouter(store = fakeStore()): {
    readonly auth: ReturnType<typeof createAuth>;
    readonly router: Router;
} {
    const router = new Router();
    const auth = createAuth(authConfig);

    registerApplicationRoutes(router, {
        auth,
        store,
    });
    router.finalize("v1");

    return { auth, router };
}

function contextFor(
    method: RequestContext["method"],
    path: string,
    params: Readonly<Record<string, string>>,
    version: RequestContext["version"],
    body: AsyncIterable<Uint8Array> = (async function* () {})(),
): RequestContext {
    return {
        method,
        url: new URL(`http://localhost${path}`),
        headers: {},
        params,
        query: new URLSearchParams(),
        ip: "127.0.0.1",
        routeName: undefined,
        version,
        body,
    };
}

describe("application routes", () => {
    it("registers both API versions and keeps the v2 summary version-specific", () => {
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
        ).type).toBe("matched");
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
        const data = response.data as {
            readonly error: {
                readonly details: readonly { readonly field: string }[];
            };
        };

        expect(response.status).toBe(422);
        expect(data.error.details.map((issue) => issue.field)).toEqual([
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
        const data = response.data as {
            readonly data: {
                readonly account: Record<string, unknown>;
            };
        };

        expect(response.status).toBe(201);
        expect(data.data.account["email"]).toBe("user@example.test");
        expect(data.data.account).not.toHaveProperty("passwordHash");
        expect(storedPasswordHash).toMatch(/^\$2[aby]\$/);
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
});
