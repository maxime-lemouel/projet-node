export interface SecurityOptions {
    /** Durée HSTS en secondes ; 0 désactive l'en-tête. */
    readonly hstsMaxAgeSeconds: number;
}

/**
 * En-têtes de sécurité d'une API. Ils sont posés par le kernel
 * (option defaultHeaders), y compris sur les réponses qui ne passent
 * pas par la chaîne de middlewares (501, 500 de dernier recours).
 */
export function securityHeaders(
    options: SecurityOptions = { hstsMaxAgeSeconds: 0 },
): Readonly<Record<string, string>> {
    return {
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
        "cross-origin-resource-policy": "same-origin",
        ...(options.hstsMaxAgeSeconds > 0
            ? {
                "strict-transport-security":
                    `max-age=${options.hstsMaxAgeSeconds}; includeSubDomains`,
            }
            : {}),
    };
}
