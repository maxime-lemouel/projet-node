import {
    createHttpMiddleware,
    createKernel,
    runChain,
    securityHeaders,
    serialize,
} from "@carnet/framework";

import { config } from "./config.js";
import "./routes.js";

const http = createHttpMiddleware(config);

export const kernel = createKernel({
    config,
    runChain,
    serialize,
    middleware: http.middleware,
    onShutdown: async () => http.dispose(),
    defaultHeaders: securityHeaders(config.http.security),
});

await kernel.boot();
const address = await kernel.start();

console.log(`API listening on http://${address.host}:${address.port}`);
