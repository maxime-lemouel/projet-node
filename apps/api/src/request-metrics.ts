import { performance } from "node:perf_hooks";

import type { FrameworkResponse, Middleware } from "@carnet/framework";

export interface RequestMetricsSnapshot {
    readonly requestCount: number;
    readonly averageDurationMs: number;
    readonly tooManyRequests: number;
}

export interface RequestMetrics {
    readonly middleware: Middleware;
    snapshot(): RequestMetricsSnapshot;
}

export function createRequestMetrics(): RequestMetrics {
    let requestCount = 0;
    let totalDurationMs = 0;
    let tooManyRequests = 0;

    const middleware: Middleware = async (context, next) => {
        const startedAt = performance.now();
        let response: FrameworkResponse | undefined;

        try {
            response = await next(context);
            return response;
        } finally {
            requestCount += 1;
            totalDurationMs += performance.now() - startedAt;

            if (response?.status === 429) {
                tooManyRequests += 1;
            }
        }
    };

    return {
        middleware,
        snapshot: () => ({
            requestCount,
            averageDurationMs: requestCount === 0
                ? 0
                : Math.round(totalDurationMs / requestCount * 100) / 100,
            tooManyRequests,
        }),
    };
}
