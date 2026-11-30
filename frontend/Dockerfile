FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_AMAP_JS_KEY
ENV VITE_AMAP_JS_KEY=${VITE_AMAP_JS_KEY} VITE_AMAP_SERVICE_HOST=/_AMapService
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node server/production.mjs server/amapProxy.ts ./server/
USER node
EXPOSE 8080
CMD ["node", "server/production.mjs"]
