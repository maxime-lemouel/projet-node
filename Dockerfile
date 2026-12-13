# Environnement de développement
FROM node:26.13.1-alpine3.24 AS development

USER node
WORKDIR /home/node

RUN mkdir node_modules


# Compilation de l'application
FROM node:26.13.1-alpine3.24 AS build

USER node
WORKDIR /home/node

# Copier les manifestes nécessaires aux npm workspaces
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node apps/api/package.json ./apps/api/package.json
COPY --chown=node:node packages/framework/package.json ./packages/framework/package.json

# Installation reproductible des dépendances
RUN npm ci

# Copier les sources et compiler
COPY --chown=node:node . .
RUN npm run build


# Image finale de production
FROM node:26.13.1-alpine3.24 AS production

ENV NODE_ENV=production
ENV PORT=3000

USER node
WORKDIR /home/node

# Bundle compilé et configuration ESM
COPY --chown=node:node --from=build /home/node/apps/api/dist/index.mjs ./index.mjs

# Dossier des fichiers téléversés, créé par node : le volume monté dessus
# hérite de ce propriétaire (sinon il appartiendrait à root).
RUN mkdir /home/node/uploads

EXPOSE 3000

CMD ["node", "index.mjs"]
