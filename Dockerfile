FROM debian:bookworm-slim AS inference
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates
WORKDIR /opt/qwen
RUN curl -fsSL --retry 3 -o /tmp/engine.tar.gz https://github.com/ggml-org/llama.cpp/releases/download/b13132/llama-b13132-bin-ubuntu-x64.tar.gz \
    && echo '881768c96a88784bfd9e90e68855612ab3929a03c2e58c80b5492fa396588529  /tmp/engine.tar.gz' | sha256sum -c - \
    && tar -xzf /tmp/engine.tar.gz --strip-components=1
RUN curl -fsSL --retry 3 -o model.gguf https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf \
    && echo '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db  model.gguf' | sha256sum -c -

FROM node:24-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium chromium-sandbox dumb-init fonts-liberation ffmpeg libgomp1 util-linux \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN mkdir -p /var/lib/waypoint && chown node:node /var/lib/waypoint
COPY --from=inference /opt/qwen /opt/qwen
RUN LD_LIBRARY_PATH=/opt/qwen /opt/qwen/llama-server --version
ENV WAYPOINT_BUNDLED_QWEN=1
COPY --chown=node:node qwen.mjs studio.mjs social.mjs inbox.mjs library.mjs rewards.mjs ./
COPY --chown=node:node package.json pilot.mjs chromium.mjs models.mjs public-proxy.mjs mobile.mjs clips.mjs local-projects.mjs server.mjs ./
COPY --chown=node:node public ./public
COPY --chown=node:node test ./test
COPY volume-init.sh /usr/local/bin/waypoint-init
RUN sed -i 's/\r$//' /usr/local/bin/waypoint-init
USER node
ENV CHROME_BIN=/usr/bin/chromium \
    BIND_ADDRESS=0.0.0.0 \
    PORT=8080
EXPOSE 8080
ENTRYPOINT ["dumb-init", "--", "/bin/sh", "/usr/local/bin/waypoint-init"]
CMD ["node", "server.mjs"]
