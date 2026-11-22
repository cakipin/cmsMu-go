FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY scripts ./scripts
RUN node scripts/build.mjs
ENV NODE_ENV=production
ENV PORT=8787
EXPOSE 8787
CMD ["node", "dist/server.mjs"]
