# syntax=docker/dockerfile:1
FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public
COPY test ./test
COPY .env.example ./

# Giveaways are stored in a JSON file; mount a volume at /app/data to persist.
RUN mkdir -p /app/data
ENV PORT=8080
EXPOSE 8080

CMD ["node", "src/server.js"]
