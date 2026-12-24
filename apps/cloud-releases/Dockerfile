FROM node:26.13.0-bookworm-slim
# The Workers runtime doesn't start without certificates.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY package.json ./
COPY node_modules ./node_modules
COPY main.mjs runtime.mjs ./
ENV NODE_COMPILE_CACHE=/srv/.cache
RUN node --import ./main.mjs --eval ""
# A deployment writes temporary files to its working directory.
USER node
WORKDIR /home/node
CMD ["node", "/srv/main.mjs"]
