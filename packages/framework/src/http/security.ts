import { lowerCaseHeaders } from "./headers.js";

export interface SecurityOptions {
    /**
     * En-têtes ajoutés à chaque réponse. Ils complètent ou remplacent les
     * valeurs par défaut ; une valeur vide retire l'en-tête.
     */
    readonly headers: Readonly<Record<string, string>>;
}

const DEFAULT_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    "cross-origin-resource-policy": "same-origin",
};

/**
 * Ils sont posés par le kernel (option defaultHeaders), y compris sur les
 * réponses qui ne passent pas par la chaîne de middlewares.
 */
export function securityHeaders(
    options: SecurityOptions = { headers: {} },
): Readonly<Record<string, string>> {
    return Object.fromEntries(
        Object.entries({
            ...DEFAULT_HEADERS,
            ...lowerCaseHeaders(options.headers),
        }).filter(([, value]) => value !== ""),
    );
}
