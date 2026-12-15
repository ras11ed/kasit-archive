FROM node:24-bookworm-slim
WORKDIR /srv/ai
COPY package.json package-lock.json ./
COPY rag/package.json ./rag/
COPY analytics/package.json ./analytics/
COPY processing/package.json processing/package-lock.json ./processing/
RUN npm ci --include=dev && npm ci --prefix processing --omit=dev \
    && mkdir -p /data/results && chown -R node:node /data /srv/ai
COPY --chown=node:node server.ts worker.ts env.ts results-store.ts tsconfig.json ./
COPY --chown=node:node rag ./rag
COPY --chown=node:node analytics ./analytics
COPY --chown=node:node processing/src ./processing/src
ENV NODE_ENV=production AI_BIND_HOST=0.0.0.0 PORT=4100 AI_RESULTS_DIR=/data/results
USER node
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "server.ts"]
