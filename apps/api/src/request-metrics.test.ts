import { describe, expect, it } from "vitest";

import type {
    FrameworkResponse,
    RequestContext,
} from "@carnet/framework";

import { createRequestMetrics } from "./request-metrics.js";

const context: RequestContext = {
    method: "GET",
    url: new URL("http://localhost/"),
    headers: {},
    params: {},
    query: new URLSearchParams(),
    ip: "127.0.0.1",
    routeName: undefined,
    version: undefined,
    body: (async function* () {})(),
};

function response(status: number): FrameworkResponse {
    return { status, headers: {}, body: new Uint8Array() };
}

describe("request metrics", () => {
    it("counts completed requests, average duration, and rate-limited responses", async () => {
        const metrics = createRequestMetrics();

        expect(metrics.snapshot()).toEqual({
            requestCount: 0,
            averageDurationMs: 0,
            tooManyRequests: 0,
        });

        await metrics.middleware(context, async () => response(200));
        await metrics.middleware(context, async () => response(429));

        const snapshot = metrics.snapshot();

        expect(snapshot.requestCount).toBe(2);
        expect(snapshot.averageDurationMs).toBeGreaterThanOrEqual(0);
        expect(snapshot.tooManyRequests).toBe(1);
    });

    it("counts requests whose downstream middleware throws", async () => {
        const metrics = createRequestMetrics();
        const failure = new Error("downstream failure");

        await expect(metrics.middleware(context, () => Promise.reject(failure)))
            .rejects.toBe(failure);

        expect(metrics.snapshot()).toMatchObject({
            requestCount: 1,
            tooManyRequests: 0,
        });
    });
});
