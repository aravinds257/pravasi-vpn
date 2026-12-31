FROM node:22-alpine

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3420
ENV DB_PATH=/app/data/pravasi-vpn.db

EXPOSE 3420

CMD ["node", "src/index.mjs"]
