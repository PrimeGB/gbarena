FROM gbarena-local-agent:test AS executor
USER root
RUN rm -rf /app && mkdir -p /workspace && chown node:node /workspace
WORKDIR /workspace
ENV REPO_DIR=""
LABEL org.gbarena.agent-executor="stage4-v1"
USER node
ENTRYPOINT []
CMD ["node", "--version"]

FROM node:20-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/agent
COPY package.json ./
COPY . ./

RUN mkdir -p /workspace && chown node:node /workspace
ENV REPO_DIR=/workspace
USER node
CMD ["node", "index.mjs"]