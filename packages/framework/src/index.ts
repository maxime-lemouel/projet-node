export type * from "./types.js";

export { validateFrameworkConfig } from "./config.js";
export {
    FORBIDDEN_UPLOAD_EXTENSIONS,
    MAX_BCRYPT_COST,
    MIN_BCRYPT_COST,
    MIN_JWT_SECRET_LENGTH,
    validateAuthConfig,
    validateDatabaseConfig,
    validateUploadsConfig,
} from "./config-sections.js";

export {
    isApiVersion,
} from "./api-version.js";

export {
    compilePattern,
    preparePath,
} from "./route-pattern.js";

export type {
    CompiledPattern,
    LiteralSegment,
    ParamSegment,
    PreparedPath,
    Segment,
    WildcardSegment,
} from "./route-pattern.js";

export {
    RouteRegistry,
} from "./route-registry.js";

export type {
    RegisteredRoute,
    RouteDefinition,
    RouteResolution,
} from "./route-registry.js";

export {
    Route,
    RouteBuilder,
    Router,
} from "./router.js";

export type {
    RouteParameters,
} from "./router.js";

export {
    createKernel,
} from "./kernel.js";

export type {
    Kernel,
    KernelAddress,
    KernelOptions,
} from "./kernel.js";

export { runChain } from "./http/chain.js";
export { createSerializer, jsonFormatter, serialize } from "./http/serializer.js";
export type { ResponseFormatter } from "./http/serializer.js";
export { createHttpMiddleware } from "./http/middlewares.js";
export type { HttpMiddleware } from "./http/middlewares.js";
export { compression } from "./http/compression.js";
export type { CompressionOptions } from "./http/compression.js";
export { createRequestMetrics } from "./http/request-metrics.js";
export type {
    RequestMetrics,
    RequestMetricsSnapshot,
} from "./http/request-metrics.js";
export { cors } from "./http/cors.js";
export type { CorsOptions } from "./http/cors.js";
export { errorHandler } from "./http/error-handler.js";
export { logger } from "./http/logger.js";
export type { LogEntry, LoggerConfig, LoggerOptions } from "./http/logger.js";
export { rateLimit } from "./http/rate-limit.js";
export type { RateLimiter, RateLimitOptions } from "./http/rate-limit.js";
export { securityHeaders } from "./http/security.js";
export type { SecurityOptions } from "./http/security.js";
export { createAuth, getAuth } from "./auth.js";
export type { AuthService } from "./auth.js";
export type { ClientLike, PoolFactory, PoolLike } from "./database.js";
export { createDatabase, Database, Transaction } from "./database.js";
export type { StoredFile, Uploads } from "./uploads.js";
export { createUploads } from "./uploads.js";
export type {
    AggregateFunction,
    ComparisonOperator,
    Page,
    QueryExecutor,
    QueryResultLike,
    SortDirection,
} from "./query-builder.js";
export { QueryBuilder } from "./query-builder.js";
export {
    ArraySchema,
    BooleanSchema,
    ListSchema,
    NumberSchema,
    ObjectSchema,
    Schema,
    StringSchema,
    VALIDATION_ERROR_CODE,
    validationErrorBody,
    validationErrorControllerResponse,
    validationErrorResponse,
    v,
    validateQuery,
    withValidatedBody,
} from "./validation.js";
export type {
    Infer,
    ObjectOutput,
    ValidatedBodyOptions,
    ValidationIssue,
    ValidationResult,
} from "./validation.js";
