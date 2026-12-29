# Task 8.3 (DEC121): the site on Railway. The variable RAILWAY_DOCKERFILE_PATH chooses this file
# (ops/runbooks/deploy.md). The three NEXT_PUBLIC_ values are public and go into the browser's
# files, so a change of one needs a new build. No secret is an ARG: an image keeps its ARGs.
# The Node image is pinned by digest, its version is that of .nvmrc (tests/unit/deploy.test.ts).
FROM node:26.13.1-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 CI=true
RUN npm install --global pnpm@12.17.0
COPY . .

FROM base AS build
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY
RUN pnpm install --frozen-lockfile --filter "@souq/web..."
RUN pnpm build && rm -rf apps/web/.next/cache

FROM base
RUN pnpm install --frozen-lockfile --prod --filter "@souq/web..." && pnpm store prune
COPY --from=build /app/apps/web/.next apps/web/.next
WORKDIR /app/apps/web
ENV NODE_ENV=production
USER node
CMD ["node", "node_modules/next/dist/bin/next", "start"]
