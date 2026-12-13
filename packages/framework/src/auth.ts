import { Buffer } from "node:buffer";

import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

import { errorResponse } from "./error-response.js";
import type {
    AuthConfig,
    AuthPrincipal,
    Middleware,
    RequestContext,
    TokenVerification,
} from "./types.js";

const principalKey: unique symbol = Symbol("authenticated-principal");

type AuthenticatedContext = RequestContext & {
    readonly [principalKey]: AuthPrincipal;
};

export interface AuthService {
    signToken(claims: { readonly sub: string; readonly role: string }): string;
    verifyToken(token: string): TokenVerification;
    readonly authenticate: Middleware;
    requireRole(...roles: string[]): Middleware;
    hashPassword(password: string): Promise<string>;
    verifyPassword(password: string, hash: string): Promise<boolean>;
}

function isAuthenticatedContext(
    context: RequestContext,
): context is AuthenticatedContext {
    return principalKey in context;
}

export function getAuth(
    context: RequestContext,
): AuthPrincipal | undefined {
    return isAuthenticatedContext(context)
        ? context[principalKey]
        : undefined;
}

function unauthorized(
    message: string,
    invalidToken: boolean,
) {
    return errorResponse(
        401,
        "UNAUTHORIZED",
        message,
        {
            "www-authenticate": invalidToken
                ? 'Bearer error="invalid_token"'
                : "Bearer",
        },
    );
}

function forbidden() {
    return errorResponse(403, "FORBIDDEN", "Insufficient role");
}

export function createAuth(config: AuthConfig): AuthService {
    function signToken(
        claims: { readonly sub: string; readonly role: string },
    ): string {
        if (claims.sub.trim() === "" || claims.role.trim() === "") {
            throw new TypeError("Token subject and role must be non-empty");
        }

        return jwt.sign(
            { role: claims.role },
            config.jwt.secret,
            {
                algorithm: "HS256",
                subject: claims.sub,
                expiresIn: config.jwt.expiresInSeconds,
                ...(config.jwt.issuer === undefined
                    ? {}
                    : { issuer: config.jwt.issuer }),
            },
        );
    }

    function verifyToken(token: string): TokenVerification {
        try {
            const verified = jwt.verify(
                token,
                config.jwt.secret,
                {
                    algorithms: ["HS256"],
                    ...(config.jwt.issuer === undefined
                        ? {}
                        : { issuer: config.jwt.issuer }),
                },
            );

            if (
                typeof verified !== "object"
                || verified === null
                || typeof verified.sub !== "string"
                || verified.sub === ""
                || typeof verified.role !== "string"
                || verified.role === ""
                || typeof verified.exp !== "number"
            ) {
                return { valid: false, reason: "invalid" };
            }

            return {
                valid: true,
                principal: {
                    sub: verified.sub,
                    role: verified.role,
                    expiresAt: verified.exp,
                },
            };
        } catch (error) {
            return {
                valid: false,
                reason: error instanceof jwt.TokenExpiredError
                    ? "expired"
                    : "invalid",
            };
        }
    }

    const authenticate: Middleware = async (context, next) => {
        if (getAuth(context) !== undefined) {
            return next(context);
        }

        const authorization = context.headers["authorization"];

        if (authorization === undefined) {
            return unauthorized("Authentication required", false);
        }

        const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());

        if (match === null) {
            return unauthorized("Invalid authorization header", true);
        }

        const token = match[1];

        if (token === undefined) {
            return unauthorized("Invalid authorization header", true);
        }

        const verification = verifyToken(token);

        if (!verification.valid) {
            return unauthorized(
                verification.reason === "expired"
                    ? "Token expired"
                    : "Invalid token",
                true,
            );
        }

        const authenticatedContext: AuthenticatedContext = {
            ...context,
            [principalKey]: verification.principal,
        };

        return next(authenticatedContext);
    };

    function requireRole(...roles: string[]): Middleware {
        if (roles.length === 0 || roles.some((role) => role.trim() === "")) {
            throw new TypeError("at least one non-empty role is required");
        }

        const authorize: Middleware = async (context, next) => {
            const principal = getAuth(context);

            if (principal === undefined) {
                return unauthorized("Authentication required", false);
            }

            return roles.includes(principal.role)
                ? next(context)
                : forbidden();
        };

        return async (context, next) => {
            if (getAuth(context) !== undefined) {
                return authorize(context, next);
            }

            return authenticate(context, (authenticatedContext) =>
                authorize(authenticatedContext, next)
            );
        };
    }

    async function hashPassword(password: string): Promise<string> {
        const bytes = Buffer.byteLength(password, "utf8");

        if (password.length === 0) {
            throw new TypeError("Password must be non-empty");
        }

        if (bytes > 72) {
            throw new TypeError("Password must not exceed 72 bytes");
        }

        return bcrypt.hash(password, config.bcrypt.cost);
    }

    async function verifyPassword(
        password: string,
        hash: string,
    ): Promise<boolean> {
        if (
            Buffer.byteLength(password, "utf8") > 72
            || !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(hash)
        ) {
            return false;
        }

        try {
            return await bcrypt.compare(password, hash);
        } catch {
            return false;
        }
    }

    return {
        signToken,
        verifyToken,
        authenticate,
        requireRole,
        hashPassword,
        verifyPassword,
    };
}