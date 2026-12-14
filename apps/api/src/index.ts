import {
    createHttpMiddleware,
    createKernel,
    runChain,
    Route,
    securityHeaders,
    serialize,
} from "@carnet/framework";

import { config } from "./config.js";
import { initializeApplicationSchema } from "./schema.js";
import { registerApplicationRoutes } from "./routes.js";
import { createRequestMetrics } from "./request-metrics.js";
import { auth, database, store, uploads } from "./services.js";

const http = createHttpMiddleware(config);
const requestMetrics = createRequestMetrics();

registerApplicationRoutes(Route, { auth, store, uploads, requestMetrics });

export const kernel = createKernel({
    config,
    runChain,
    serialize,
    middleware: [requestMetrics.middleware, ...http.middleware],
    // Ouverture : la base d'abord (échec = pas de démarrage), puis le dépôt de fichiers.
    onBoot: async () => {
        await database.connect();
        try {
            await initializeApplicationSchema(database);
            await uploads.init();
        } catch (error) {
            await database.close();
            throw error;
        }
    },
    // Fermeture : le serveur n'accepte plus rien et a fini ses requêtes en cours.
    onShutdown: async () => {
        http.dispose();
        await database.close();
    },
    defaultHeaders: securityHeaders(config.http.security),
});

await kernel.boot();
const address = await kernel.start();

console.log(`API listening on http://${address.host}:${address.port}`);
