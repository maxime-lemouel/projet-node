import {
    createHttpMiddleware,
    createKernel,
    runChain,
    securityHeaders,
    serialize,
} from "@carnet/framework";

import { config } from "./config.js";
import "./routes.js";

export const kernel = createKernel({
    config,
    runChain,
    serialize,
    middleware: createHttpMiddleware(config),
    defaultHeaders: securityHeaders(config.http.security),
});

await kernel.boot();
const address = await kernel.start();

console.log(`API listening on http://${address.host}:${address.port}`);
