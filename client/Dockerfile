# Aora website — production image for the OVHcloud VPS (Next.js standalone server).
# NEXT_PUBLIC_* values are compiled into the browser bundle, so they are build args.

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT_STANDALONE=1
ARG NEXT_PUBLIC_SITE_URL=https://joinaoramail.com
ARG NEXT_PUBLIC_API_URL=/api
ARG NEXT_PUBLIC_WEBMAIL_URL=https://mail.joinaoramail.com/SOGo
ARG NEXT_PUBLIC_DOMAIN_REGISTRAR_URL=
ARG NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION=
ARG NEXT_PUBLIC_BING_SITE_VERIFICATION=
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_WEBMAIL_URL=$NEXT_PUBLIC_WEBMAIL_URL \
    NEXT_PUBLIC_DOMAIN_REGISTRAR_URL=$NEXT_PUBLIC_DOMAIN_REGISTRAR_URL \
    NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION=$NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION \
    NEXT_PUBLIC_BING_SITE_VERIFICATION=$NEXT_PUBLIC_BING_SITE_VERIFICATION \
    NEXT_PUBLIC_USE_MOCK_API=false
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build \
 && cp -r public .next/standalone/ \
 && cp -r .next/static .next/standalone/.next/

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /app/.next/standalone ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/robots.txt').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# PID 1 signal handling comes from `init: true` in docker-compose.yml.
CMD ["node", "server.js"]
