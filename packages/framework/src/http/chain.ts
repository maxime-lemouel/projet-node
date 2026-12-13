import type { Next, RequestContext, RunChain } from "../types.js";

/**
 * Exécute les middlewares en oignon puis la fin de chaîne.
 *
 * Chaque middleware agit avant et après `next(context)`. Il peut aussi
 * répondre sans appeler `next`, ce qui court-circuite la suite.
 */
export const runChain: RunChain = (middlewares, context, final) => {
    const dispatch = async (
        index: number,
        currentContext: RequestContext,
    ) => {
        const middleware = middlewares[index];

        if (middleware === undefined) {
            return final(currentContext);
        }

        let called = false;
        const next: Next = async (nextContext) => {
            if (called) {
                throw new Error("next() called more than once");
            }

            called = true;
            return dispatch(index + 1, nextContext);
        };

        return middleware(currentContext, next);
    };

    return dispatch(0, context);
};
