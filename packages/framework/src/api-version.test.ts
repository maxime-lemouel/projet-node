import { describe, expect, it } from "vitest";
import { isApiVersion } from "./api-version.js";

describe("isApiVersion", () => {
    it.each([
        "v1",
        "v2",
        "v10",
        "v0",
        "v123",
    ])("accepte %s", (value) => {
        expect(isApiVersion(value)).toBe(true);
    });

    it.each([
        "",
        "1",
        "V1",
        "version1",
        "v",
        "v-1",
        "v1.0",
        "v1beta",
        "/v1",
        "v 1",
    ])("refuse %s", (value) => {
        expect(isApiVersion(value)).toBe(false);
    });
});