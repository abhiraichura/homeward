# Stage 1: build the web app and the server.
FROM node:22-bookworm-slim AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages packages
COPY server server
COPY app app
RUN npm ci --no-audit --no-fund
RUN npm run build

# Stage 2: a small runtime with only the server's own dependencies (no React Native tooling).
FROM node:22-bookworm-slim
WORKDIR /repo
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data
COPY package.json package-lock.json ./
COPY packages packages
COPY server/package.json server/package.json
COPY app/package.json app/package.json
RUN npm ci --omit=dev -w @homeward/server --no-audit --no-fund
COPY --from=build /repo/server/dist server/dist
COPY --from=build /repo/server/public server/public
COPY --from=build /repo/app/dist app/dist
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/config').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/dist/main.js"]
