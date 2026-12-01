FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . ./

ENV REPO_DIR=/repo
RUN git config --global --add safe.directory /repo
CMD ["node", "index.mjs"]