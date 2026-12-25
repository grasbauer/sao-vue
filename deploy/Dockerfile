FROM node:24-alpine
WORKDIR /app
COPY api/tryton.mjs api/tryton.mjs
COPY deploy/demo-proxy.mjs deploy/demo-proxy.mjs
USER node
ENV HOST=0.0.0.0 PORT=8787
EXPOSE 8787
CMD ["node", "deploy/demo-proxy.mjs"]
