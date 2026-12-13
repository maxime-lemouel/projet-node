import {
    createHttpMiddleware,
    createKernel,
    runChain,
    securityHeaders,
    serialize,
} from "@carnet/framework";

import { config } from "./config.js";
import "./routes.js";
import { database, uploads } from "./services.js";

const http = createHttpMiddleware(config);

export const kernel = createKernel({
    config,
    runChain,
    serialize,
    middleware: http.middleware,
    // Ouverture : la base d'abord (échec = pas de démarrage), puis le dépôt de fichiers.
    onBoot: async () => {
        await database.connect();
        await uploads.init();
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
