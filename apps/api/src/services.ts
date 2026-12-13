import { createAuth, createDatabase, createUploads } from "@carnet/framework";

import { config } from "./config.js";

/**
 * Services de l'application, créés une fois et importés là où il le faut
 * (pas de conteneur d'injection : un simple import).
 * Rien ne s'ouvre ici : la base s'ouvre dans `onBoot` du kernel.
 */
import { ApplicationStore } from "./store.js";

export const database = createDatabase(config.database);
export const auth = createAuth(config.auth);
export const uploads = createUploads(config.uploads);
export const store = new ApplicationStore(database);
