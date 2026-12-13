import type { CompressionOptions } from "./http/compression.js";
import type { CorsOptions } from "./http/cors.js";
import type { LoggerConfig } from "./http/logger.js";
import type { RateLimitOptions } from "./http/rate-limit.js";
import type { SecurityOptions } from "./http/security.js";

/**
 * Versions d'API acceptées par le framework.
 * Exemple : v1, v2, v10.
 */
export type ApiVersion = `v${number}`;

/**
 * Méthodes HTTP prises en charge par le framework.
 */
export type HttpMethod =
    | "GET"
    | "POST"
    | "PUT"
    | "PATCH"
    | "DELETE"
    | "HEAD"
    | "OPTIONS";

/**
 * Format commun des erreurs HTTP produites par le Kernel.
 *
 * Ce contrat est partagé avec les blocs B et C afin que leurs
 * composants puissent produire et interpréter les mêmes erreurs.
 */
export interface ErrorBody {
    readonly error: {
        readonly code: string;
        readonly message: string;
        readonly details: readonly unknown[];
    };
}

/**
 * Contexte transmis aux middlewares et aux contrôleurs.
 *
 * Les clés de headers doivent être normalisées en minuscules.
 *
 * Attention : readonly protège les propriétés au niveau TypeScript.
 * URL et URLSearchParams restent modifiables à l'exécution.
 */
export interface RequestContext {
    readonly method: HttpMethod;
    readonly url: URL;
    readonly headers: Readonly<Record<string, string>>;
    readonly params: Readonly<Record<string, string>>;
    readonly query: URLSearchParams;
    readonly ip: string;
    readonly routeName: string | undefined;
    readonly version: ApiVersion | undefined;

    /**
     * Flux brut du corps de la requête HTTP entrante.
     *
     * Il expose les octets reçus depuis Node.js sous forme de flux
     * asynchrone. Les blocs B et C peuvent le consommer pour traiter
     * le corps de la requête.
     *
     * Le Kernel ne parse pas et ne consomme pas ce flux avant
     * de transmettre le contexte à la chaîne de traitement.
     */
    readonly body: AsyncIterable<Uint8Array>;
}

/**
 * Réponse métier produite par un contrôleur.
 *
 * Le contrôleur décrit les données et leur format.
 * Le sérialiseur se charge de fabriquer la réponse HTTP.
 */
export interface ControllerResponse<T = unknown> {
    readonly format: string;
    readonly data: T;
    readonly status?: number;
    readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Réponse HTTP normalisée par un sérialiseur.
 *
 * Le corps peut être classique (Uint8Array)
 * ou transmis progressivement (AsyncIterable).
 */
export interface FrameworkResponse {
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: Uint8Array | AsyncIterable<Uint8Array>;
}

/**
 * Fonction appelée par un middleware pour poursuivre la chaîne.
 *
 * Le contexte transmis peut être un nouveau contexte,
 * sans modifier celui reçu initialement.
 */
export type Next = (
    context: RequestContext,
) => Promise<FrameworkResponse>;

/**
 * Middleware asynchrone du framework.
 */
export type Middleware = (
    context: RequestContext,
    next: Next,
) => Promise<FrameworkResponse>;

/**
 * Exécute une chaîne de middlewares puis appelle la fonction finale.
 *
 * Ce contrat est destiné au bloc B.
 * Le Kernel fournit les middlewares, le contexte et le traitement final.
 * L'implémentation de la chaîne de middlewares appartient au bloc B.
 */
export type RunChain = (
    middlewares: readonly Middleware[],
    context: RequestContext,
    final: Next,
) => Promise<FrameworkResponse>;

/**
 * Fonction exécutée pour traiter une route.
 */
export type Controller = (
    context: RequestContext,
) => Promise<ControllerResponse>;

/**
 * Convertit une réponse métier de contrôleur en réponse HTTP normalisée.
 *
 * Ce contrat est destiné au bloc B.
 * Le Kernel fournit la réponse du contrôleur au sérialiseur et utilise
 * la FrameworkResponse produite pour écrire la réponse HTTP.
 * L'implémentation du sérialiseur, notamment JSON par défaut,
 * appartient au bloc B.
 */
export type ControllerResponseSerializer = (
    response: ControllerResponse,
) => Promise<FrameworkResponse>;

export interface DatabaseConfig {
    readonly host: string;
    readonly port: number;
    readonly database: string;
    readonly user: string;
    readonly password: string;
    readonly maxConnections: number;
    readonly idleTimeoutMs: number;
    readonly connectionTimeoutMs: number;
}

export interface AuthConfig {
    readonly jwt: {
        readonly secret: string;
        readonly expiresInSeconds: number;
        readonly issuer?: string;
    };
    readonly bcrypt: {
        readonly cost: number;
    };
}

export interface UploadConfig {
    readonly directory: string;
    readonly maxFileSizeBytes: number;
    readonly allowedTypes: Readonly<Record<string, string>>;
}

export interface AuthPrincipal {
    readonly sub: string;
    readonly role: string;
    readonly expiresAt: number;
}

export type TokenVerification =
    | { readonly valid: true; readonly principal: AuthPrincipal }
    | {
        readonly valid: false;
        readonly reason: "expired" | "invalid";
    };

/**
 * Configuration du framework.
 */
export interface FrameworkConfig {
    readonly server: {
        readonly host: string;
        readonly port: number;
        readonly shutdownTimeoutMs: number;
        readonly trustProxy: boolean;
    };

    readonly routing: {
        readonly defaultVersion: ApiVersion;
    };

    /** Sections HTTP : une section absente désactive la fonctionnalité. */
    readonly http?: {
        readonly cors?: CorsOptions;
        readonly security?: SecurityOptions;
        readonly rateLimit?: RateLimitOptions;
        readonly compression?: CompressionOptions;
        readonly logger?: LoggerConfig;
    };

    readonly database?: DatabaseConfig;
    readonly auth?: AuthConfig;
    readonly uploads?: UploadConfig;
}