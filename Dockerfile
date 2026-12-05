FROM node:26.13.1-alpine3.24 AS development

USER node

WORKDIR /home/node

FROM node:26.13.1-alpine3.24 AS build

USER node

WORKDIR /home/node

COPY --chown=node:node . .

RUN npm install && npm run build

FROM node:26.13.1-alpine3.24 AS production

USER node

WORKDIR /home/node

COPY --chown=node:node --from=build /home/node/package.json /home/node/package.json
COPY --chown=node:node --from=build /home/node/package-lock.json /home/node/package-lock.json
COPY --chown=node:node --from=build /home/node/dist /home/node/dist

RUN npm install --omit dev

CMD [ "npm", "start" ]

EXPOSE 8000
