FROM node:20-alpine

WORKDIR /app
COPY crypto-helper.mjs server.mjs ./

ENV PORT=8787
ENV HOST=0.0.0.0
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 8787

CMD ["node", "server.mjs"]
