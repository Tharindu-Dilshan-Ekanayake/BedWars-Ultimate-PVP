# Build A Fort game server for Boxity Legion hosting (game id: build-a-fort).
#
#   - listens on $PORT (Legion injects it; 2567 when run by hand)
#   - GET /health answers 200 at once (the readiness / liveness probes)
#   - runs as the non-root `node` user
#   - SIGTERM (a deploy or scale-down): Colyseus disconnects every player, then the process exits;
#     browsers resolve again and join a match on the new pod (nothing is stored: matches are made new)
#
# Build from this folder:  docker build -t build-a-fort-server ./server
# Run by hand:              docker run -p 2567:2567 build-a-fort-server

FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=2567
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/build ./build
COPY --chown=node:node package.json ./
USER node
EXPOSE 2567
# node itself is PID 1 (not npm), so SIGTERM reaches the server's own shutdown
CMD ["node", "build/index.js"]
