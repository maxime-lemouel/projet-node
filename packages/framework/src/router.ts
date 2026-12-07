import type {
    ApiVersion,
    Controller,
    HttpMethod,
    Middleware,
} from "./types.js";
import { isApiVersion } from "./api-version.js";
import { compilePattern, type CompiledPattern } from "./route-pattern.js";
import {
    RouteRegistry,
    type RouteDefinition,
    type RouteResolution,
} from "./route-registry.js";

interface GroupOptions {
    readonly prefix?: string;
    readonly namePrefix?: string;
    readonly middleware?: readonly Middleware[];
    readonly version?: string;
}

interface GroupContext {
    readonly prefix: string;
    readonly namePrefix: string;
    readonly middleware: readonly Middleware[];
    readonly version: ApiVersion | undefined;
    readonly versionOverridden: boolean;
}

interface PendingDeclaration {
    readonly method: HttpMethod;
    readonly path: string;
    readonly controller: Controller;
    readonly group: GroupContext;
    readonly middleware: Middleware[];
    name: string | undefined;
    version: ApiVersion | undefined;
    versionOverridden: boolean;
}

interface NamedRoute {
    readonly pattern: CompiledPattern;
    readonly name: string;
}

export type RouteParameters = Readonly<
    Record<string, string | number>
>;

export class RouteBuilder {
    constructor(private readonly declaration: PendingDeclaration) {}

    name(name: string): this {
        if (name.length === 0) {
            throw new Error("Route name cannot be empty");
        }

        this.declaration.name = name;
        return this;
    }

    version(version: string): this {
        if (!isApiVersion(version)) {
            throw new Error(
                `Invalid API version "${version}". Expected format: v followed by digits.`,
            );
        }

        this.declaration.version = version;
        this.declaration.versionOverridden = true;
        return this;
    }

    unversioned(): this {
        this.declaration.version = undefined;
        this.declaration.versionOverridden = true;
        return this;
    }

    middleware(...middlewares: Middleware[]): this {
        this.declaration.middleware.push(...middlewares);
        return this;
    }
}

export class Router {
    private readonly registry = new RouteRegistry();

    private readonly declarations: PendingDeclaration[] = [];

    private readonly groupStack: GroupContext[] = [];

    private namedRoutes = new Map<string, NamedRoute>();

    private finalized = false;

    private readonly rootGroup: GroupContext = {
        prefix: "",
        namePrefix: "",
        middleware: [],
        version: undefined,
        versionOverridden: false,
    };

    private currentGroup(): GroupContext {
        const group = this.groupStack.at(-1);

        return group ?? this.rootGroup;
    }

    group(options: GroupOptions, callback: () => void): void {
        if (this.finalized) {
            throw new Error("Cannot declare a group after finalize()");
        }

        let selectedVersion = this.currentGroup().version;
        let versionOverridden = this.currentGroup().versionOverridden;

        if (options.version !== undefined) {
            if (!isApiVersion(options.version)) {
                throw new Error(
                    `Invalid API version "${options.version}". Expected format: v followed by digits.`,
                );
            }

            selectedVersion = options.version;
            versionOverridden = true;
        }

        const parent = this.currentGroup();

        const context: GroupContext = {
            prefix: parent.prefix + this.groupPrefix(options.prefix),
            namePrefix: parent.namePrefix + (options.namePrefix ?? ""),
            middleware: [
                ...parent.middleware,
                ...(options.middleware ?? []),
            ],
            version: selectedVersion,
            versionOverridden,
        };

        this.groupStack.push(context);

        const declarationCount = this.declarations.length;

        try {
            callback();
        } catch (error) {
            this.declarations.splice(declarationCount);
            throw error;
        } finally {
            this.groupStack.pop();
        }
    }

    private groupPrefix(prefix: string | undefined): string {
        if (prefix === undefined || prefix === "" || prefix === "/") {
            return "";
        }

        return prefix;
    }

    private declare(
        method: HttpMethod,
        path: string,
        controller: Controller,
    ): RouteBuilder {
        if (this.finalized) {
            throw new Error("Cannot declare a route after finalize()");
        }

        const group = this.currentGroup();

        const declaration: PendingDeclaration = {
            method,
            path,
            controller,
            group,
            middleware: [...group.middleware],
            name: undefined,
            version: group.version,
            versionOverridden: group.versionOverridden,
        };

        this.declarations.push(declaration);

        return new RouteBuilder(declaration);
    }

    get(path: string, controller: Controller): RouteBuilder {
        return this.declare("GET", path, controller);
    }

    post(path: string, controller: Controller): RouteBuilder {
        return this.declare("POST", path, controller);
    }

    put(path: string, controller: Controller): RouteBuilder {
        return this.declare("PUT", path, controller);
    }

    patch(path: string, controller: Controller): RouteBuilder {
        return this.declare("PATCH", path, controller);
    }

    delete(path: string, controller: Controller): RouteBuilder {
        return this.declare("DELETE", path, controller);
    }

    head(path: string, controller: Controller): RouteBuilder {
        return this.declare("HEAD", path, controller);
    }

    options(path: string, controller: Controller): RouteBuilder {
        return this.declare("OPTIONS", path, controller);
    }

    private fullPattern(
        declaration: PendingDeclaration,
        defaultVersion: ApiVersion,
    ): string {
        const version = declaration.versionOverridden
            ? declaration.version
            : defaultVersion;

        const versionPrefix = version === undefined ? "" : `/${version}`;

        const routePath =
            declaration.path === "/" ? "" : declaration.path;

        const fullPattern =
            versionPrefix + declaration.group.prefix + routePath;

        return fullPattern === "" ? "/" : fullPattern;
    }

    private fullName(declaration: PendingDeclaration): string | undefined {
        if (declaration.name === undefined) {
            return undefined;
        }

        return declaration.group.namePrefix + declaration.name;
    }

    finalize(defaultVersion: ApiVersion): void {
        if (this.finalized) {
            throw new Error("Router is already finalized");
        }

        if (!isApiVersion(defaultVersion)) {
            throw new Error(`Invalid default API version "${defaultVersion}"`);
        }

        this.registry.clear();

        const namedRoutes = new Map<string, NamedRoute>();

        try {
            for (const declaration of this.declarations) {
                const pattern = this.fullPattern(
                    declaration,
                    defaultVersion,
                );

                const name = this.fullName(declaration);
                const compiled = compilePattern(pattern);

                if (name !== undefined) {
                    const previous = namedRoutes.get(name);

                    if (previous !== undefined) {
                        throw new Error(
                            `Duplicate route name "${name}": "${previous.pattern.source}" and "${pattern}"`,
                        );
                    }

                    namedRoutes.set(name, {
                        pattern: compiled,
                        name,
                    });
                }

                const version = declaration.versionOverridden
                    ? declaration.version
                    : defaultVersion;

                const definition: RouteDefinition = {
                    method: declaration.method,
                    pattern,
                    controller: declaration.controller,
                    middleware: declaration.middleware,
                    name,
                    version,
                };

                this.registry.register(definition);
            }

            this.registry.finalize();

            this.namedRoutes = namedRoutes;
            this.finalized = true;
        } catch (error) {
            this.registry.clear();
            this.namedRoutes.clear();
            this.finalized = false;
            throw error;
        }
    }

    resolve(method: HttpMethod, pathname: string): RouteResolution {
        if (!this.finalized) {
            throw new Error("Cannot resolve routes before finalize()");
        }

        return this.registry.resolve(method, pathname);
    }

    url(name: string, params: RouteParameters = {}): string {
        if (!this.finalized) {
            throw new Error("Cannot generate URLs before finalize()");
        }

        const route = this.namedRoutes.get(name);

        if (route === undefined) {
            throw new Error(`Unknown route name "${name}".`);
        }

        const values = new Map(Object.entries(params));

        for (const parameterName of values.keys()) {
            if (!route.pattern.paramNames.includes(parameterName)) {
                throw new Error(
                    `Route "${name}": extra parameter "${parameterName}".`,
                );
            }
        }

        const segments: string[] = [];

        for (const segment of route.pattern.segments) {
            if (segment.type === "literal") {
                segments.push(segment.value);
                continue;
            }

            const value = values.get(segment.name);

            if (value === undefined) {
                throw new Error(
                    `Route "${name}": missing parameter "${segment.name}".`,
                );
            }

            const text = String(value);

            if (segment.type === "wildcard") {
                const parts = text.split("/");

                for (const part of parts) {
                    this.validateParameterValue(name, segment.name, part);
                }

                segments.push(parts.map((part) => encodeURIComponent(part)).join("/"));
                continue;
            }

            this.validateParameterValue(name, segment.name, text);
            segments.push(encodeURIComponent(text) + segment.suffix);
        }
        return segments.length === 0 ? "/" : `/${segments.join("/")}`;
    }

    private validateParameterValue(
        routeName: string,
        parameterName: string,
        value: string,
    ): void {
        if (
            value.length === 0 ||
            value.includes("\0") ||
            value === "." ||
            value === ".."
        ) {
            throw new Error(
                `Route "${routeName}": invalid value for parameter "${parameterName}".`,
            );
        }
    }

    clear(): void {
        this.registry.clear();
        this.declarations.length = 0;
        this.groupStack.length = 0;
        this.namedRoutes.clear();
        this.finalized = false;
    }
}

export const Route = new Router();
