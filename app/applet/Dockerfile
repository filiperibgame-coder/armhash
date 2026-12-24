FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json ./
RUN npm install --include=dev --legacy-peer-deps
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --production --legacy-peer-deps
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/server-vps-miner.ts ./server-vps-miner.ts
COPY --from=builder /app/src ./src
COPY --from=builder /app/native ./native
COPY --from=builder /app/index.html ./index.html
COPY --from=builder /app/metadata.json ./metadata.json

ENV PORT=3000
EXPOSE 3000
CMD ["npx", "tsx", "server.ts"]
