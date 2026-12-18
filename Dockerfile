# Indico Hub no Cloud Run (ou em qualquer host com Docker).
# Os dados ficam em DATA_DIR (no Cloud Run: um bucket do Cloud Storage montado em /dados).
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app

# Dependências primeiro, para aproveitar o cache entre builds.
COPY package.json package-lock.json ./
COPY scripts/copy-fonts.js ./scripts/copy-fonts.js
RUN npm ci --omit=dev

COPY . .
# Garante as fontes mesmo que o postinstall tenha rodado antes da cópia do código.
RUN node scripts/copy-fonts.js

# O Cloud Run define PORT (8080); o servidor lê process.env.PORT.
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.js"]
