## Utiliser le framework

L'application (`apps/api`) utilise le kernel exposé par `@carnet/framework`, configure ses services PostgreSQL/authentification et déclare les routes propres au carnet de voyage.

### 1. Déclarer une route

`apps/api/src/routes.ts` :

```ts
import { Route } from "@carnet/framework";

Route.get("/health", async () => ({
    format: "json",
    data: { status: "ok" },
}))
    .name("health")
    .unversioned();
```

- `Route.get(chemin, contrôleur)` associe une méthode et un chemin à un contrôleur.
- Le contrôleur renvoie une réponse métier (`format` + `data`) ; le framework fabrique la réponse HTTP.
- `.unversioned()` sert la route sur `/health` au lieu de `/v1/health`. Sans cet appel, une route reçoit la version par défaut (`v1`).

### 2. Configurer l'application

`apps/api/src/config.ts` regroupe toute la configuration. C'est le seul fichier qui lit les variables d'environnement :

```ts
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
```

| Variable d'environnement | Rôle | Valeur si absente ou vide |
|---|---|---|
| `HOST` | Adresse d'écoute du serveur | `0.0.0.0` (toutes les interfaces) |
| `PORT` | Port d'écoute (`0` = port choisi par le système) | `3000` |
| `TRUST_PROXY` | `true` derrière un proxy (Traefik) : l'IP du client est lue dans `X-Forwarded-For` | `false` |

Les deux autres valeurs sont fixées dans le code :

- `shutdownTimeoutMs` (8000) : durée maximale laissée aux requêtes en cours lors de l'arrêt. Elle reste inférieure aux 10 secondes après lesquelles Docker force l'arrêt du conteneur.
- `defaultVersion` (`v1`) : version donnée aux routes déclarées sans version.

Exemple de lancement avec un autre port :

```bash
PORT=4000 npm run dev --workspace=@carnet/api
```

### 3. Démarrer le kernel

`apps/api/src/index.ts` est le fichier de démarrage. Il exporte le kernel une seule fois :

```ts
import { createKernel, runChain, serialize } from "@carnet/framework";

import { config } from "./config.js";
import "./routes.js";

export const kernel = createKernel({ config, runChain, serialize });

await kernel.boot();   // valide la configuration, finalise les routes
const address = await kernel.start();   // ouvre le serveur HTTP

console.log(`API listening on http://${address.host}:${address.port}`);
```

La configuration est lue dans `apps/api/src/config.ts`, seul endroit qui lit les variables d'environnement. Si une valeur est invalide, le kernel refuse de démarrer et nomme la valeur fautive, par exemple :

```
TypeError: server.port must be an integer between 0 and 65535
```

### 4. Tester en local

Lancer l'API en mode développement (relance automatique à chaque modification) :

```bash
npm run dev --workspace=@carnet/api
```

Dans un second terminal :

```bash
curl -i http://localhost:3000/health
```

Résultat attendu : `HTTP/1.1 200 OK` et `{"status":"ok"}`.

Route inexistante, résultat attendu `404` au format d'erreur commun :

```bash
curl -i http://localhost:3000/v1/inexistant
```

```json
{"error":{"code":"NOT_FOUND","message":"Route not found","details":[]}}
```

Méthode non autorisée, résultat attendu `405` avec l'en-tête `allow: GET` :

```bash
curl -i -X POST http://localhost:3000/health
```

### 5. Arrêt propre

`Ctrl+C` (signal SIGINT) ou `docker compose stop` (signal SIGTERM) déclenchent l'arrêt gracieux : le serveur n'accepte plus de connexions, les requêtes en cours se terminent (au maximum `shutdownTimeoutMs`, 8 secondes), puis le processus se termine.

## API du carnet de voyage

Au démarrage, l'application crée ou met à jour les tables `users`, `journeys`, `stages` et `comments`. Les routes métier existent en `/v1` et `/v2`. Crée un compte puis envoie le jeton reçu avec `Authorization: Bearer <token>` pour les routes protégées.

| Méthode | Route | Accès |
|---|---|---|
| `POST` | `/v1/auth/register`, `/v2/auth/register` | Public |
| `POST` | `/v1/auth/login`, `/v2/auth/login` | Public |
| `GET`, `PATCH` | `/v1/auth/me`, `/v2/auth/me` | Connecté |
| `POST` | `/v1/auth/me/avatar`, `/v2/auth/me/avatar` | Connecté |
| `GET`, `POST` | `/v1/journeys`, `/v2/journeys` | Connecté |
| `GET`, `PATCH`, `DELETE` | `/v1/journeys/{journeyId}`, `/v2/journeys/{journeyId}` | Connecté; modification réservée au propriétaire |
| `POST` | `/v1/journeys/{journeyId}/cover`, `/v2/journeys/{journeyId}/cover` | Propriétaire |
| `GET`, `POST` | `/v1/journeys/{journeyId}/stages`, `/v2/journeys/{journeyId}/stages` | Connecté |
| `GET`, `PATCH`, `DELETE` | `/v1/journeys/{journeyId}/stages/{stageId}`, `/v2/journeys/{journeyId}/stages/{stageId}` | Connecté; modification réservée au propriétaire |
| `POST` | `/v1/journeys/{journeyId}/stages/{stageId}/photo`, `/v2/journeys/{journeyId}/stages/{stageId}/photo` | Propriétaire |
| `GET`, `POST` | `/v1/journeys/{journeyId}/comments`, `/v2/journeys/{journeyId}/comments` | Connecté |
| `PATCH`, `DELETE` | `/v1/comments/{commentId}`, `/v2/comments/{commentId}` | Auteur; le propriétaire du carnet peut aussi supprimer |
| `GET`, `HEAD` | `/files/{name}` | Public; le nom doit désigner un fichier généré par l'API |
| `GET` | `/metrics` | Public; compte JSON des comptes, carnets, étapes, commentaires et métriques HTTP |

Les deux versions ont les mêmes opérations, mais pas les mêmes réponses de lecture. La liste v1 renvoie seulement `id`, `title`, `summary`, `createdAt` et `stageCount`. La liste v2 ajoute l'auteur, `coverUrl`, les tags et `updatedAt`. Le détail v2 renvoie aussi les étapes (triées par position) et les commentaires dans la même réponse HTTP.

`/metrics` inclut les compteurs cumulés de requêtes terminées (`requestCount`), leur durée moyenne en millisecondes (`averageDurationMs`) et le nombre de réponses `429` (`tooManyRequests`), en plus des totaux issus de la base. La durée inclut les middlewares HTTP, notamment la compression et la limitation de débit.

Les listes acceptent `page` et `perPage`; toute valeur de `perPage` supérieure à 100 est ramenée à 100. La liste des carnets accepte également `authorId`, `search` (titre et résumé), `visibility` (`private` ou `public`) et `sort` (`createdAt`, `title`, `stageCount` ou `commentCount`), avec `direction` (`asc` ou `desc`). Les carnets privés ne sont visibles que par leur propriétaire; les carnets publics sont consultables par les utilisateurs connectés. Les suppressions de commentaires sont logiques (`deleted_at`) et ceux-ci ne sont plus renvoyés.

Les routes d'upload attendent le fichier brut dans le corps HTTP, avec son type dans `Content-Type` (pas de formulaire multipart). Exemple :

```bash
curl -X POST http://localhost:3000/v1/auth/me/avatar \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: image/png" \
  --data-binary "@avatar.png"
```

Le nom du fichier est généré par le serveur; l'URL retournée (`avatarUrl`, `coverUrl` ou `photoUrl`) peut être utilisée pour le lire. Les erreurs de validation renvoient le statut `422` et le détail des champs.

### Maj projet
1. Vérifier le dépôt
```bash
git status
```
2. Récupérer les modifications
```bash
git pull --ff-only origin master
```
3. Reconstruire l'image
```bash
sudo docker compose -f compose.production.yaml build
```
4. Redéployer
```bash
sudo docker compose -f compose.production.yaml up -d --wait
```
5. Vérifier les conteneurs
```bash
sudo docker compose -f compose.production.yaml ps
```
6. Tester l'API
```bash
curl -i https://node.axiome-industries.duckdns.org/health
```

## Réponses, middlewares et sécurité

- `runChain` exécute les middlewares en oignon puis la fin de chaîne ; `serialize` produit du JSON, `createSerializer` permet d'ajouter des formats.
- `createHttpMiddleware(config)` assemble, dans l'ordre : logger, gestion des erreurs, CORS, compression, gestion des erreurs, rate limit.
- Les en-têtes de sécurité sont passés au kernel (`defaultHeaders`) pour couvrir toutes les réponses.
- Les réglages sont dans la section `http` de `apps/api/src/config.ts`, validée au démarrage.
- Une origine non autorisée reçoit un 403.
- Limites : le compteur du rate limit est en mémoire (un seul conteneur) et les réponses en flux ne sont pas compressées.

| Variable d'environnement | Rôle | Valeur si absente ou vide |
|---|---|---|
| `CORS_ENABLED` | `false` désactive le CORS | activé |
| `LOG_FORMAT` | `json` ou `text` | `json` |
| `CORS_ORIGINS` | Origines autorisées, séparées par des virgules | aucune |
| `RATE_LIMIT_MAX` | Requêtes par fenêtre et par IP | `100` |
| `RATE_LIMIT_WINDOW_MS` | Durée de la fenêtre glissante (ms) | `60000` |
