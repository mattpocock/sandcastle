# The sandbox image. Sandcastle needs git and a POSIX shell with setsid, tail,
# head and wc; the agent needs its CLI. Add other agents' CLIs here.
#
# The donor image ships the shim @cloudflare/sandbox runs in the container.
# Keep its tag equal to the @cloudflare/sandbox version in package.json.
ARG SANDBOX_TOOLS_IMAGE=docker.io/cloudflare/sandbox:1.0.3
FROM ${SANDBOX_TOOLS_IMAGE} AS sandbox-tools

FROM node:24-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates curl git ripgrep \
  && rm -rf /var/lib/apt/lists/*
# Claude Code. Its postinstall copies the native binary into place.
RUN npm install --global @anthropic-ai/claude-code
# Commands run as `agent` (uid 1000, home /home/agent); sudo ones as root.
RUN usermod --login agent --home /home/agent --move-home node \
  && groupmod --new-name agent node
COPY --from=sandbox-tools /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
WORKDIR /home/agent
CMD ["sleep", "infinity"]
