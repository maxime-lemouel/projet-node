import {
    Route,
    Router,
    getAuth,
    validationErrorControllerResponse,
    validateQuery,
    v,
    withValidatedBody,
} from "@carnet/framework";
import type {
    ControllerResponse,
    RequestContext,
    ValidationIssue,
} from "@carnet/framework";

import type { AuthService } from "@carnet/framework";

import {
    createCommentSchema,
    createJourneySchema,
    createStageSchema,
    loginSchema,
    pageQuerySchema,
    paginationQuerySchema,
    registerAccountSchema,
    updateCommentSchema,
    updateJourneySchema,
    updateProfileSchema,
    updateStageSchema,
} from "./schemas.js";
import type { ApiStore, Journey } from "./store.js";

interface RouteDependencies {
    readonly auth: AuthService;
    readonly store: ApiStore;
}

function json(
    data: unknown,
    status = 200,
): ControllerResponse {
    return { format: "json", status, data };
}

function failure(
    status: number,
    code: string,
    message: string,
): ControllerResponse {
    return json({
        error: { code, message, details: [] },
    }, status);
}

function validationFailure(
    field: string,
    code: string,
    message: string,
): ControllerResponse {
    const issue: ValidationIssue = { field, code, message };

    return validationErrorControllerResponse([issue]);
}

function versioned(
    context: RequestContext,
    data: unknown,
    status = 200,
    meta: Readonly<Record<string, unknown>> = {},
): ControllerResponse {
    const responseMeta = {
        ...meta,
        ...(context.version === "v2" ? { apiVersion: "v2" } : {}),
    };

    return json({
        data,
        ...(Object.keys(responseMeta).length === 0
            ? {}
            : { meta: responseMeta }),
    }, status);
}

function uuidParam(
    context: RequestContext,
    name: string,
): string | undefined {
    const parsed = v.string().uuid().validate(context.params[name]);

    return parsed.success ? parsed.data : undefined;
}

function accountId(context: RequestContext): string | undefined {
    return getAuth(context)?.sub;
}

function canReadJourney(
    journey: Journey,
    userId: string,
): boolean {
    return journey.ownerId === userId || journey.visibility === "public";
}

function isUniqueViolation(error: unknown): boolean {
    return typeof error === "object"
        && error !== null
        && "code" in error
        && error.code === "23505";
}

function pageQuery(context: RequestContext) {
    return validateQuery(pageQuerySchema, context.query);
}

function paginationQuery(context: RequestContext) {
    return validateQuery(paginationQuerySchema, context.query);
}

function registerAuthRoutes(
    router: Router,
    dependencies: RouteDependencies,
): void {
    const { auth, store } = dependencies;

    router.post(
        "/auth/register",
        withValidatedBody(registerAccountSchema, async (_context, input) => {
            const email = input.email.toLowerCase();

            if (await store.findAccountByEmail(email) !== undefined) {
                return failure(409, "EMAIL_IN_USE", "Email is already registered");
            }

            const passwordHash = await auth.hashPassword(input.password);

            try {
                const account = await store.createAccount({
                    email,
                    displayName: input.displayName,
                    passwordHash,
                });

                return versioned(
                    _context,
                    { account: store.toPublicAccount(account) },
                    201,
                );
            } catch (error) {
                if (isUniqueViolation(error)) {
                    return failure(
                        409,
                        "EMAIL_IN_USE",
                        "Email is already registered",
                    );
                }

                throw error;
            }
        }),
    ).name("auth.register");

    router.post(
        "/auth/login",
        withValidatedBody(loginSchema, async (context, input) => {
            const account = await store.findAccountByEmail(
                input.email.toLowerCase(),
            );

            if (
                account === undefined
                || !await auth.verifyPassword(input.password, account.passwordHash)
            ) {
                return failure(401, "INVALID_CREDENTIALS", "Invalid email or password");
            }

            const token = auth.signToken({
                sub: account.id,
                role: account.role,
            });

            return versioned(context, {
                token,
                tokenType: "Bearer",
            });
        }),
    ).name("auth.login");
}

function registerAuthenticatedRoutes(
    router: Router,
    dependencies: RouteDependencies,
    version: "v1" | "v2",
): void {
    const { auth, store } = dependencies;

    router.group({ middleware: [auth.authenticate] }, () => {
        router.get(
            "/auth/me",
            async (context) => {
                const id = accountId(context);

                if (id === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }

                const account = await store.findAccountById(id);

                return account === undefined
                    ? failure(404, "NOT_FOUND", "Account not found")
                    : versioned(context, { account });
            },
        ).name("auth.me");

        router.patch(
            "/auth/me",
            withValidatedBody(updateProfileSchema, async (context, input) => {
                const id = accountId(context);

                if (id === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }

                if (input.displayName === undefined) {
                    return validationFailure(
                        "displayName",
                        "required",
                        "must be provided",
                    );
                }

                const account = await store.updateAccount(id, input.displayName);

                return account === undefined
                    ? failure(404, "NOT_FOUND", "Account not found")
                    : versioned(context, { account });
            }),
        ).name("auth.update");

        router.get(
            "/journeys",
            async (context) => {
                const userId = accountId(context);

                if (userId === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }

                const parsed = pageQuery(context);

                if (!parsed.success) {
                    return validationErrorControllerResponse(parsed.issues);
                }

                const page = await store.listJourneys(userId, parsed.data);

                return versioned(context, page.data, 200, page.meta);
            },
        ).name("journeys.index");

        router.post(
            "/journeys",
            withValidatedBody(createJourneySchema, async (context, input) => {
                const userId = accountId(context);

                if (userId === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }

                const journey = await store.createJourney({
                    ownerId: userId,
                    title: input.title,
                    description: input.description ?? null,
                    visibility: input.visibility,
                });

                return versioned(context, journey, 201);
            }),
        ).name("journeys.create");

        router.get(
            "/journeys/{journeyId}",
            async (context) => {
                const userId = accountId(context);
                const id = uuidParam(context, "journeyId");

                if (userId === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }
                if (id === undefined) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const journey = await store.findJourney(id);

                return journey === undefined || !canReadJourney(journey, userId)
                    ? failure(404, "NOT_FOUND", "Journey not found")
                    : versioned(context, journey);
            },
        ).name("journeys.show");

        router.patch(
            "/journeys/{journeyId}",
            withValidatedBody(updateJourneySchema, async (context, input) => {
                const userId = accountId(context);
                const id = uuidParam(context, "journeyId");

                if (userId === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }
                if (id === undefined) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }
                if (Object.values(input).every((value) => value === undefined)) {
                    return validationFailure(
                        "",
                        "required",
                        "at least one journey field must be provided",
                    );
                }

                const journey = await store.findJourney(id);

                if (journey === undefined || journey.ownerId !== userId) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const updated = await store.updateJourney(id, input);

                return updated === undefined
                    ? failure(404, "NOT_FOUND", "Journey not found")
                    : versioned(context, updated);
            }),
        ).name("journeys.update");

        router.delete(
            "/journeys/{journeyId}",
            async (context) => {
                const userId = accountId(context);
                const id = uuidParam(context, "journeyId");

                if (userId === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }
                if (id === undefined) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const journey = await store.findJourney(id);

                if (journey === undefined || journey.ownerId !== userId) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const deleted = await store.deleteJourney(id);

                return deleted
                    ? versioned(context, { deleted: true })
                    : failure(404, "NOT_FOUND", "Journey not found");
            },
        ).name("journeys.delete");

        if (version === "v2") {
            router.get(
                "/journeys/{journeyId}/summary",
                async (context) => {
                    const userId = accountId(context);
                    const id = uuidParam(context, "journeyId");

                    if (userId === undefined) {
                        return failure(
                            401,
                            "UNAUTHORIZED",
                            "Authentication required",
                        );
                    }
                    if (id === undefined) {
                        return failure(404, "NOT_FOUND", "Journey not found");
                    }

                    const journey = await store.findJourney(id);

                    if (
                        journey === undefined
                        || !canReadJourney(journey, userId)
                    ) {
                        return failure(404, "NOT_FOUND", "Journey not found");
                    }

                    const [stageCount, commentCount] = await Promise.all([
                        store.countStages(id),
                        store.countJourneyComments(id),
                    ]);

                    return versioned(context, {
                        journey,
                        stageCount,
                        commentCount,
                    });
                },
            ).name("journeys.summary");
        }

        router.get(
            "/journeys/{journeyId}/stages",
            async (context) => {
                const userId = accountId(context);
                const journeyId = uuidParam(context, "journeyId");

                if (userId === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }
                if (journeyId === undefined) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const journey = await store.findJourney(journeyId);

                if (
                    journey === undefined
                    || !canReadJourney(journey, userId)
                ) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const parsed = paginationQuery(context);

                if (!parsed.success) {
                    return validationErrorControllerResponse(parsed.issues);
                }

                const page = await store.listStages(journeyId, parsed.data);

                return versioned(context, page.data, 200, page.meta);
            },
        ).name("stages.index");

        router.post(
            "/journeys/{journeyId}/stages",
            withValidatedBody(createStageSchema, async (context, input) => {
                const userId = accountId(context);
                const journeyId = uuidParam(context, "journeyId");

                if (userId === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }
                if (journeyId === undefined) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const journey = await store.findJourney(journeyId);

                if (journey === undefined || journey.ownerId !== userId) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                try {
                    const stage = await store.createStage({
                        journeyId,
                        title: input.title,
                        description: input.description ?? null,
                        location: input.location ?? null,
                        visitedOn: input.visitedOn ?? null,
                        ...(input.position === undefined
                            ? {}
                            : { position: input.position }),
                    });

                    return versioned(context, stage, 201);
                } catch (error) {
                    if (isUniqueViolation(error)) {
                        return failure(
                            409,
                            "STAGE_POSITION_IN_USE",
                            "The position is already used in this journey",
                        );
                    }

                    throw error;
                }
            }),
        ).name("stages.create");

        router.get(
            "/journeys/{journeyId}/stages/{stageId}",
            async (context) => {
                const userId = accountId(context);
                const journeyId = uuidParam(context, "journeyId");
                const stageId = uuidParam(context, "stageId");

                if (
                    userId === undefined
                    || journeyId === undefined
                    || stageId === undefined
                ) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                const [journey, stage] = await Promise.all([
                    store.findJourney(journeyId),
                    store.findStage(journeyId, stageId),
                ]);

                if (
                    journey === undefined
                    || !canReadJourney(journey, userId)
                    || stage === undefined
                ) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                return versioned(context, stage);
            },
        ).name("stages.show");

        router.patch(
            "/journeys/{journeyId}/stages/{stageId}",
            withValidatedBody(updateStageSchema, async (context, input) => {
                const userId = accountId(context);
                const journeyId = uuidParam(context, "journeyId");
                const stageId = uuidParam(context, "stageId");

                if (
                    userId === undefined
                    || journeyId === undefined
                    || stageId === undefined
                ) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }
                if (Object.values(input).every((value) => value === undefined)) {
                    return failure(
                        422,
                        "VALIDATION_ERROR",
                        "At least one stage field is required",
                    );
                }

                const journey = await store.findJourney(journeyId);

                if (journey === undefined || journey.ownerId !== userId) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                try {
                    const stage = await store.updateStage(
                        journeyId,
                        stageId,
                        input,
                    );

                    return stage === undefined
                        ? failure(404, "NOT_FOUND", "Stage not found")
                        : versioned(context, stage);
                } catch (error) {
                    if (isUniqueViolation(error)) {
                        return failure(
                            409,
                            "STAGE_POSITION_IN_USE",
                            "The position is already used in this journey",
                        );
                    }

                    throw error;
                }
            }),
        ).name("stages.update");

        router.delete(
            "/journeys/{journeyId}/stages/{stageId}",
            async (context) => {
                const userId = accountId(context);
                const journeyId = uuidParam(context, "journeyId");
                const stageId = uuidParam(context, "stageId");

                if (
                    userId === undefined
                    || journeyId === undefined
                    || stageId === undefined
                ) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                const journey = await store.findJourney(journeyId);

                if (journey === undefined || journey.ownerId !== userId) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                const deleted = await store.deleteStage(journeyId, stageId);

                return deleted
                    ? versioned(context, { deleted: true })
                    : failure(404, "NOT_FOUND", "Stage not found");
            },
        ).name("stages.delete");

        router.get(
            "/journeys/{journeyId}/stages/{stageId}/comments",
            async (context) => {
                const userId = accountId(context);
                const journeyId = uuidParam(context, "journeyId");
                const stageId = uuidParam(context, "stageId");

                if (
                    userId === undefined
                    || journeyId === undefined
                    || stageId === undefined
                ) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                const [journey, stage] = await Promise.all([
                    store.findJourney(journeyId),
                    store.findStage(journeyId, stageId),
                ]);

                if (
                    journey === undefined
                    || !canReadJourney(journey, userId)
                    || stage === undefined
                ) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                const parsed = paginationQuery(context);

                if (!parsed.success) {
                    return validationErrorControllerResponse(parsed.issues);
                }

                const page = await store.listComments(stageId, parsed.data);

                return versioned(context, page.data, 200, page.meta);
            },
        ).name("comments.index");

        router.post(
            "/journeys/{journeyId}/stages/{stageId}/comments",
            withValidatedBody(createCommentSchema, async (context, input) => {
                const userId = accountId(context);
                const journeyId = uuidParam(context, "journeyId");
                const stageId = uuidParam(context, "stageId");

                if (
                    userId === undefined
                    || journeyId === undefined
                    || stageId === undefined
                ) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                const journey = await store.findJourney(journeyId);
                const stage = await store.findStage(journeyId, stageId);

                if (
                    journey === undefined
                    || !canReadJourney(journey, userId)
                    || stage === undefined
                ) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                const comment = await store.createComment({
                    stageId,
                    authorId: userId,
                    body: input.body,
                });

                return versioned(context, comment, 201);
            }),
        ).name("comments.create");

        router.patch(
            "/comments/{commentId}",
            withValidatedBody(updateCommentSchema, async (context, input) => {
                const userId = accountId(context);
                const commentId = uuidParam(context, "commentId");

                if (userId === undefined || commentId === undefined) {
                    return failure(404, "NOT_FOUND", "Comment not found");
                }

                const comment = await store.findComment(commentId);

                if (comment === undefined || comment.authorId !== userId) {
                    return failure(404, "NOT_FOUND", "Comment not found");
                }

                const updated = await store.updateComment(
                    commentId,
                    userId,
                    input.body,
                );

                return updated === undefined
                    ? failure(404, "NOT_FOUND", "Comment not found")
                    : versioned(context, updated);
            }),
        ).name("comments.update");

        router.delete(
            "/comments/{commentId}",
            async (context) => {
                const userId = accountId(context);
                const commentId = uuidParam(context, "commentId");

                if (userId === undefined || commentId === undefined) {
                    return failure(404, "NOT_FOUND", "Comment not found");
                }

                const comment = await store.findComment(commentId);

                if (
                    comment === undefined
                    || (
                        comment.authorId !== userId
                        && comment.journeyOwnerId !== userId
                    )
                ) {
                    return failure(404, "NOT_FOUND", "Comment not found");
                }

                const deleted = await store.deleteComment(commentId);

                return deleted
                    ? versioned(context, { deleted: true })
                    : failure(404, "NOT_FOUND", "Comment not found");
            },
        ).name("comments.delete");
    });
}

export function registerApplicationRoutes(
    router: Router,
    dependencies: RouteDependencies,
): void {
    router.get("/health", async () =>
        json({ status: "ok" })
    ).name("health").unversioned();

    for (const version of ["v1", "v2"] as const) {
        router.group({ version, namePrefix: `${version}.` }, () => {
            registerAuthRoutes(router, dependencies);
            registerAuthenticatedRoutes(router, dependencies, version);
        });
    }
}

