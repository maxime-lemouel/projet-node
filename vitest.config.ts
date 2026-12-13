import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        coverage: {
            provider: "v8",
            include: [
                "packages/framework/src/**/*.ts",
                "apps/api/src/**/*.ts",
            ],
            exclude: ["**/*.test.ts"],
            thresholds: {
                statements: 79,
                branches: 72,
                functions: 80,
                lines: 79,
            },
        },
    },
});
