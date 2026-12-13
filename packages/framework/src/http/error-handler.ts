import type { Middleware } from "../types.js";
import { errorResponse } from "./error-response.js";

/**
 * Transforme une exception (contrôleur, sérialiseur, middleware de route)
 * en réponse 500. Les middlewares placés avant lui reçoivent ainsi une
 * réponse normale et peuvent encore ajouter leurs en-têtes et la journaliser.
 */
export function errorHandler(
    report: (error: unknown) => void = (error) => console.error(error),
): Middleware {
    return async (context, next) => {
        try {
            return await next(context);
        } catch (error) {
            report(error);
            return errorResponse(
                500,
                "INTERNAL_SERVER_ERROR",
                "Internal server error",
            );
        }
    };
}
