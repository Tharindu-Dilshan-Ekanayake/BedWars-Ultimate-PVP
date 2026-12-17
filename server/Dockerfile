# Build A Fort game server for Boxity Legion hosting (game id: build-a-fort).
#
#   - listens on $PORT (Legion injects it; 2567 when run by hand)
#   - GET /health answers 200 at once (the readiness / liveness probes)
#   - runs as the non-root `node` user
#   - SIGTERM (a deploy or scale-down): Colyseus disconnects every player, each world room saves
#     and gives its world back, then the process exits; browsers resolve again and rejoin the new pod
#   - MONGODB_URI (injected, one database per game + channel) is the world store
#
# Build from this folder:  docker build -t build-a-fort-server ./server
# Run by hand:              docker run -p 2567:2567 -e MONGODB_URI=... build-a-fort-server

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
# the file store (only used when MONGODB_URI is missing) needs a writable folder
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 2567
# node itself is PID 1 (not npm), so SIGTERM reaches the server's own shutdown
CMD ["node", "build/index.js"]
