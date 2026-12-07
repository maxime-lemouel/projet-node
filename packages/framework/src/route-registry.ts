import type {
    ApiVersion,
    Controller,
    HttpMethod,
    Middleware,
} from "./types.js";
import {
    compilePattern,
    type CompiledPattern,
    type PreparedPath,
} from "./route-pattern.js";
import { preparePath } from "./route-pattern.js";

export interface RouteDefinition {
    readonly method: HttpMethod;
    readonly pattern: string;
    readonly controller: Controller;
    readonly middleware: readonly Middleware[];
    readonly name: string | undefined;
    readonly version: ApiVersion | undefined;
}

export interface RegisteredRoute {
    readonly method: HttpMethod;
    readonly pattern: CompiledPattern;
    readonly controller: Controller;
    readonly middleware: readonly Middleware[];
    readonly name: string | undefined;
    readonly version: ApiVersion | undefined;
}

export type RouteResolution =
    | {
    readonly type: "matched";
    readonly route: RegisteredRoute;
    readonly params: Record<string, string>;
}
    | {
    readonly type: "not_found";
}
    | {
    readonly type: "method_not_allowed";
    readonly allow: readonly HttpMethod[];
};

interface PendingRoute {
    readonly definition: RouteDefinition;
    readonly registrationIndex: number;
}

interface DynamicRoute {
    readonly route: RegisteredRoute;
    readonly registrationIndex: number;
}

const NO_MATCH: RouteResolution = { type: "not_found" };

function duplicateSignature(pattern: CompiledPattern): string {
    return pattern.segments.map((segment) => {
        if (segment.type === "literal") {
            return `L:${segment.value}`;
        }

        if (segment.type === "param") {
            return `P:${segment.suffix}`;
        }

        return "W";
    }).join("/");
}

function sortedMethods(methods: Set<HttpMethod>): readonly HttpMethod[] {
    return [...methods].sort((left, right) => left.localeCompare(right));
}

function matchingDynamicRoutes(
    path: PreparedPath,
    fixed: readonly DynamicRoute[],
    wildcard: readonly DynamicRoute[],
): readonly {
    readonly route: RegisteredRoute;
    readonly params: Record<string, string>;
}[] {
    const candidates = [...fixed, ...wildcard].sort(
        (left, right) => left.registrationIndex - right.registrationIndex,
    );

    const matches: {
        readonly route: RegisteredRoute;
        readonly params: Record<string, string>;
    }[] = [];

    for (const candidate of candidates) {
        const params = candidate.route.pattern.matchPreparedPath(path);

        if (params !== null) {
            matches.push({
                route: candidate.route,
                params,
            });
        }
    }

    return matches;
}

export class RouteRegistry {
    private readonly pendingRoutes: PendingRoute[] = [];

    private staticRoutes = new Map<
        string,
        Map<HttpMethod, RegisteredRoute>
    >();

    private dynamicRoutesBySegmentCount = new Map<number, DynamicRoute[]>();

    private wildcardRoutes: DynamicRoute[] = [];

    private finalized = false;

    register(definition: RouteDefinition): void {
        if (this.finalized) {
            throw new Error(
                "Cannot register a route after finalize(); call clear() first",
            );
        }

        this.pendingRoutes.push({
            definition: {
                method: definition.method,
                pattern: definition.pattern,
                controller: definition.controller,
                middleware: [...definition.middleware],
                name: definition.name,
                version: definition.version,
            },
            registrationIndex: this.pendingRoutes.length,
        });
    }

    finalize(): void {
        if (this.finalized) {
            throw new Error("RouteRegistry is already finalized");
        }

        const staticRoutes = new Map<
            string,
            Map<HttpMethod, RegisteredRoute>
        >();

        const dynamicRoutesBySegmentCount = new Map<number, DynamicRoute[]>();
        const wildcardRoutes: DynamicRoute[] = [];
        const seenSignatures = new Map<string, Map<HttpMethod, string>>();

        for (const pending of this.pendingRoutes) {
            const definition = pending.definition;
            const compiled = compilePattern(definition.pattern);
            const signature = duplicateSignature(compiled);

            let methodsForSignature = seenSignatures.get(signature);

            if (methodsForSignature === undefined) {
                methodsForSignature = new Map<HttpMethod, string>();
                seenSignatures.set(signature, methodsForSignature);
            }

            const previousPattern = methodsForSignature.get(definition.method);

            if (previousPattern !== undefined) {
                throw new Error(
                    `Duplicate route for method ${definition.method}: "${previousPattern}" and "${definition.pattern}"`,
                );
            }

            methodsForSignature.set(definition.method, definition.pattern);

            const route: RegisteredRoute = {
                method: definition.method,
                pattern: compiled,
                controller: definition.controller,
                middleware: definition.middleware,
                name: definition.name,
                version: definition.version,
            };

            if (compiled.isStatic) {
                let routesForPath = staticRoutes.get(definition.pattern);

                if (routesForPath === undefined) {
                    routesForPath = new Map<HttpMethod, RegisteredRoute>();
                    staticRoutes.set(definition.pattern, routesForPath);
                }

                routesForPath.set(definition.method, route);
            } else {
                const dynamicRoute: DynamicRoute = {
                    route,
                    registrationIndex: pending.registrationIndex,
                };

                const hasWildcard = compiled.segments.some(
                    (segment) => segment.type === "wildcard",
                );

                if (hasWildcard) {
                    wildcardRoutes.push(dynamicRoute);
                } else {
                    const segmentCount = compiled.segments.length;
                    let routesForCount =
                        dynamicRoutesBySegmentCount.get(segmentCount);

                    if (routesForCount === undefined) {
                        routesForCount = [];
                        dynamicRoutesBySegmentCount.set(
                            segmentCount,
                            routesForCount,
                        );
                    }

                    routesForCount.push(dynamicRoute);
                }
            }
        }

        this.staticRoutes = staticRoutes;
        this.dynamicRoutesBySegmentCount = dynamicRoutesBySegmentCount;
        this.wildcardRoutes = wildcardRoutes;
        this.finalized = true;
    }

    resolve(method: HttpMethod, pathname: string): RouteResolution {
        if (!this.finalized) {
            throw new Error("Cannot resolve routes before finalize()");
        }

        const prepared = preparePath(pathname);

        if (prepared === null) {
            return NO_MATCH;
        }

        const staticRoutesForPath = this.staticRoutes.get(pathname);
        const staticRoute = staticRoutesForPath?.get(method);

        if (staticRoute !== undefined) {
            return {
                type: "matched",
                route: staticRoute,
                params: {},
            };
        }

        const fixedCandidates =
            this.dynamicRoutesBySegmentCount.get(prepared.raw.length) ?? [];

        const dynamicMatches = matchingDynamicRoutes(
            prepared,
            fixedCandidates,
            this.wildcardRoutes,
        );

        for (const match of dynamicMatches) {
            if (match.route.method === method) {
                return {
                    type: "matched",
                    route: match.route,
                    params: match.params,
                };
            }
        }

        const allowedMethods = new Set<HttpMethod>();

        if (staticRoutesForPath !== undefined) {
            for (const registeredMethod of staticRoutesForPath.keys()) {
                allowedMethods.add(registeredMethod);
            }
        }

        for (const match of dynamicMatches) {
            allowedMethods.add(match.route.method);
        }

        if (allowedMethods.size === 0) {
            return NO_MATCH;
        }

        return {
            type: "method_not_allowed",
            allow: sortedMethods(allowedMethods),
        };
    }

    clear(): void {
        this.pendingRoutes.length = 0;
        this.staticRoutes.clear();
        this.dynamicRoutesBySegmentCount.clear();
        this.wildcardRoutes.length = 0;
        this.finalized = false;
    }
}