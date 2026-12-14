import {
    Router,
    getAuth,
    validationErrorControllerResponse,
    validateQuery,
    v,
    withValidatedBody,
} from "@carnet/framework";
import type {
    ControllerResponse,
    Infer,
    RequestContext,
    ValidationIssue,
    ValidationResult,
} from "@carnet/framework";

import type { AuthService, Uploads } from "@carnet/framework";

import {
    createCommentSchema,
    createJourneySchema,
    createStageSchema,
    loginSchema,
    pageQuerySchema,
    paginationQuerySchema,
    registerAccountSchema,
    storedFileSchema,
    updateCommentSchema,
    updateJourneySchema,
    updateProfileSchema,
    updateStageSchema,
} from "./schemas.js";
import type {
    Account,
    ApiStore,
    Journey,
} from "./store.js";
import type { RequestMetrics } from "./request-metrics.js";

interface RouteDependencies {
    readonly auth: AuthService;
    readonly store: ApiStore;
    readonly uploads: Uploads;
    readonly requestMetrics: RequestMetrics;
}

const API_VERSIONS: readonly ("v1" | "v2")[] = ["v1", "v2"];

type PageQuery = Infer<typeof pageQuerySchema>;
type PaginationQuery = Infer<typeof paginationQuerySchema>;

function clampPerPage<T extends { readonly perPage: number }>(
    parsed: ValidationResult<T>,
): ValidationResult<T> {
    if (!parsed.success) {
        return parsed;
    }

    return {
        success: true,
        data: {
            ...parsed.data,
            perPage: Math.min(parsed.data.perPage, 100),
        },
    };
}

function json(data: unknown, status = 200): ControllerResponse {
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

function fileUrl(fileName: string | null): string | null {
    return fileName === null
        ? null
        : `/files/${encodeURIComponent(fileName)}`;
}

function accountView(account: Account) {
    return {
        id: account.id,
        email: account.email,
        displayName: account.displayName,
        role: account.role,
        createdAt: account.createdAt,
        avatarUrl: fileUrl(account.avatarFileName),
    };
}

function authorView(author: Journey["author"]) {
    return {
        id: author.id,
        displayName: author.displayName,
        avatarUrl: fileUrl(author.avatarFileName),
    };
}

function journeyV1(journey: Journey) {
    return {
        id: journey.id,
        title: journey.title,
        summary: journey.summary,
        createdAt: journey.createdAt,
        stageCount: journey.stageCount,
    };
}

function journeyV2(journey: Journey) {
    return {
        ...journeyV1(journey),
        author: authorView(journey.author),
        coverUrl: fileUrl(journey.coverFileName),
        tags: journey.tags,
        updatedAt: journey.updatedAt,
        commentCount: journey.commentCount,
        visibility: journey.visibility,
    };
}

function stageView(stage: JourneyStage) {
    return {
        ...stage,
        photoUrl: fileUrl(stage.photoFileName),
        author: authorView(stage.author),
    };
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

function canReadJourney(journey: Journey, userId: string): boolean {
    return journey.ownerId === userId || journey.visibility === "public";
}

function isUniqueViolation(error: unknown): boolean {
    return typeof error === "object"
        && error !== null
        && "code" in error
        && error.code === "23505";
}

function parsePageQuery(
    context: RequestContext,
): ValidationResult<PageQuery> {
    return clampPerPage(validateQuery(pageQuerySchema, context.query));
}

function parsePaginationQuery(
    context: RequestContext,
): ValidationResult<PaginationQuery> {
    return clampPerPage(
        validateQuery(paginationQuerySchema, context.query),
    );
}

async function saveUpload(
    context: RequestContext,
    uploads: Uploads,
): Promise<
    | { readonly success: true; readonly name: string }
    | { readonly success: false; readonly response: ControllerResponse }
> {
    const response = await uploads.save(context);

    if (response.status !== 201) {
        return { success: false, response };
    }

    const parsed = storedFileSchema.validate(response.data);

    if (!parsed.success) {
        throw new Error("Upload service returned invalid file metadata");
    }

    return { success: true, name: parsed.data.name };
}

export function registerApplicationRoutes(
    router: Router,
    dependencies: RouteDependencies,
): void {
    const { auth, store, uploads, requestMetrics } = dependencies;

    router.get("/health", async () =>
        json({ status: "ok" })
    ).name("health").unversioned();

    router.get("/metrics", async () =>
        json({
            ...await store.getMetrics(),
            ...requestMetrics.snapshot(),
        })
    ).name("metrics").unversioned();

    router.get(
        "/files/{name}",
        async () => failure(404, "NOT_FOUND", "File not found"),
    ).middleware(uploads.serve).name("files.serve").unversioned();
    router.head(
        "/files/{name}",
        async () => failure(404, "NOT_FOUND", "File not found"),
    ).middleware(uploads.serve).name("files.head").unversioned();

    for (const version of API_VERSIONS) {
        router.group({ version, namePrefix: `${version}.` }, () => {
            registerAuthRoutes(router, dependencies);
            registerAuthenticatedRoutes(router, dependencies);
        });
    }
}

function registerAuthRoutes(
    router: Router,
    dependencies: RouteDependencies,
): void {
    const { auth, store } = dependencies;

    router.post(
        "/auth/register",
        withValidatedBody(registerAccountSchema, async (context, input) => {
            const email = input.email.toLowerCase();

            if (await store.findAccountByEmail(email) !== undefined) {
                return failure(
                    409,
                    "ACCOUNT_CONFLICT",
                    "Unable to register account",
                );
            }

            const passwordHash = await auth.hashPassword(input.password);

            try {
                const account = await store.createAccount({
                    email,
                    displayName: input.displayName,
                    passwordHash,
                });

                return versioned(
                    context,
                    { account: accountView(store.toPublicAccount(account)) },
                    201,
                );
            } catch (error) {
                if (isUniqueViolation(error)) {
                    return failure(
                        409,
                        "ACCOUNT_CONFLICT",
                        "Unable to register account",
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

            if (account === undefined) {
                await auth.hashPassword(input.password);
                return failure(
                    401,
                    "INVALID_CREDENTIALS",
                    "Invalid email or password",
                );
            }

            if (!await auth.verifyPassword(input.password, account.passwordHash)) {
                return failure(
                    401,
                    "INVALID_CREDENTIALS",
                    "Invalid email or password",
                );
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
): void {
    const { auth, store, uploads } = dependencies;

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
                    : versioned(context, { account: accountView(account) });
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
                    : versioned(context, { account: accountView(account) });
            }),
        ).name("auth.update");

        router.post(
            "/auth/me/avatar",
            async (context) => {
                const id = accountId(context);

                if (id === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }

                const saved = await saveUpload(context, uploads);

                if (!saved.success) {
                    return saved.response;
                }

                const account = await store.updateAccountAvatar(id, saved.name);

                return account === undefined
                    ? failure(404, "NOT_FOUND", "Account not found")
                    : versioned(context, { account: accountView(account) });
            },
        ).name("auth.avatar");

        router.get(
            "/journeys",
            async (context) => {
                const userId = accountId(context);

                if (userId === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }

                const parsed = parsePageQuery(context);

                if (!parsed.success) {
                    return validationErrorControllerResponse(parsed.issues);
                }

                const page = await store.listJourneys(userId, parsed.data);
                const items = context.version === "v1"
                    ? page.data.map(journeyV1)
                    : page.data.map(journeyV2);

                return versioned(context, items, 200, page.meta);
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
                    summary: input.summary ?? null,
                    tags: input.tags,
                    visibility: input.visibility,
                });

                return versioned(
                    context,
                    context.version === "v1"
                        ? journeyV1(journey)
                        : journeyV2(journey),
                    201,
                );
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

                if (journey === undefined || !canReadJourney(journey, userId)) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                if (context.version === "v1") {
                    return versioned(context, journeyV1(journey));
                }

                const [stages, comments] = await Promise.all([
                    store.getJourneyStages(id),
                    store.getJourneyComments(id),
                ]);

                return versioned(context, {
                    ...journeyV2(journey),
                    stages: stages.map(stageView),
                    comments,
                });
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
                    : versioned(
                        context,
                        context.version === "v1"
                            ? journeyV1(updated)
                            : journeyV2(updated),
                    );
            }),
        ).name("journeys.update");

        router.post(
            "/journeys/{journeyId}/cover",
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

                const saved = await saveUpload(context, uploads);

                if (!saved.success) {
                    return saved.response;
                }

                const updated = await store.updateJourneyCover(id, saved.name);

                return updated === undefined
                    ? failure(404, "NOT_FOUND", "Journey not found")
                    : versioned(context, {
                        coverUrl: fileUrl(updated.coverFileName),
                    });
            },
        ).name("journeys.cover");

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

                if (journey === undefined || !canReadJourney(journey, userId)) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const parsed = parsePaginationQuery(context);

                if (!parsed.success) {
                    return validationErrorControllerResponse(parsed.issues);
                }

                const page = await store.listStages(journeyId, parsed.data);

                return versioned(
                    context,
                    page.data.map(stageView),
                    200,
                    page.meta,
                );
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

                    return versioned(context, stageView(stage), 201);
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

                return versioned(context, stageView(stage));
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
                    return validationFailure(
                        "",
                        "required",
                        "at least one stage field must be provided",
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
                        : versioned(context, stageView(stage));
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

        router.post(
            "/journeys/{journeyId}/stages/{stageId}/photo",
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

                const existingStage = await store.findStage(journeyId, stageId);

                if (existingStage === undefined) {
                    return failure(404, "NOT_FOUND", "Stage not found");
                }

                const saved = await saveUpload(context, uploads);

                if (!saved.success) {
                    return saved.response;
                }

                const stage = await store.updateStagePhoto(
                    journeyId,
                    stageId,
                    saved.name,
                );

                return stage === undefined
                    ? failure(404, "NOT_FOUND", "Stage not found")
                    : versioned(context, {
                        photoUrl: fileUrl(stage.photoFileName),
                    });
            },
        ).name("stages.photo");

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
            "/journeys/{journeyId}/comments",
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

                if (journey === undefined || !canReadJourney(journey, userId)) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const parsed = parsePaginationQuery(context);

                if (!parsed.success) {
                    return validationErrorControllerResponse(parsed.issues);
                }

                const page = await store.listComments(journeyId, parsed.data);

                return versioned(context, page.data, 200, page.meta);
            },
        ).name("comments.index");

        router.post(
            "/journeys/{journeyId}/comments",
            withValidatedBody(createCommentSchema, async (context, input) => {
                const userId = accountId(context);
                const journeyId = uuidParam(context, "journeyId");

                if (userId === undefined) {
                    return failure(401, "UNAUTHORIZED", "Authentication required");
                }
                if (journeyId === undefined) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const journey = await store.findJourney(journeyId);

                if (journey === undefined || !canReadJourney(journey, userId)) {
                    return failure(404, "NOT_FOUND", "Journey not found");
                }

                const comment = await store.createComment({
                    journeyId,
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

type JourneyStage = Awaited<
    ReturnType<ApiStore["getJourneyStages"]>
>[number];

