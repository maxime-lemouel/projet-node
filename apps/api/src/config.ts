import type { FrameworkConfig } from "@carnet/framework";

const host = process.env["HOST"];
const port = process.env["PORT"];

export const config: FrameworkConfig = {
    server: {
        host: host === undefined || host.trim() === ""
            ? "0.0.0.0"
            : host,
        port: port === undefined || port.trim() === ""
            ? 3000
            : Number(port),
        shutdownTimeoutMs: 8000,
        trustProxy: process.env["TRUST_PROXY"] === "true",
    },
    routing: {
        defaultVersion: "v1",
    },
};