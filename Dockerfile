FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --chown=node:node package.json ./
COPY --chown=node:node portal/ ./portal/
COPY --chown=node:node shared/ ./shared/
COPY --chown=node:node agent-worker/ ./agent-worker/
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
CMD ["node","portal/server.mjs"]
