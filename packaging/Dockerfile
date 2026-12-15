# SPDX-License-Identifier: Apache-2.0
# Copyright (c) 2026 Vatsal Shah

# Air-gap image for LocalSutra AI.
# Build on a connected machine, from the repository root:
#   docker build -f packaging/Dockerfile -t localsutra-ai:local .
# After the image is already on the offline machine:
#   docker run --rm --network none localsutra-ai:local
# That command runs doctor. Do not pull or build this image from the test suite.

FROM node:22-bookworm-slim

LABEL org.opencontainers.image.title="LocalSutra AI"
LABEL org.opencontainers.image.description="Offline-first CLI. This image does not run npm install."
LABEL org.opencontainers.image.licenses="Apache-2.0"

WORKDIR /opt/localsutra

# The program has zero npm dependencies. Do not add a package install.
COPY . .

# Official node image provides a non-root user named node. This file does not measure that uid.
USER node

CMD ["node", "packages/cli/index.mjs", "doctor"]
