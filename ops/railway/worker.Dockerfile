# Task 8.3 (DEC121): the worker on Railway, chosen by RAILWAY_DOCKERFILE_PATH. Node runs its
# TypeScript as it is, so there is no build. It opens no port and needs no public address.
FROM node:26.13.1-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5
WORKDIR /app
ENV CI=true
RUN npm install --global pnpm@12.17.0
COPY . .
RUN pnpm install --frozen-lockfile --prod --filter "@souq/worker..." && pnpm store prune
WORKDIR /app/apps/worker
ENV NODE_ENV=production
# DEC121: glibc gives the large buffers of an image back to the system at once. Without this the
# memory grows from image to image and passes half a gigabyte at the third (plan/task-8.3.md).
ENV MALLOC_ARENA_MAX=2 MALLOC_MMAP_THRESHOLD_=131072 MALLOC_TRIM_THRESHOLD_=131072
USER node
CMD ["node", "src/main.ts"]
