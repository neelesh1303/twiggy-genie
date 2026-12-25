FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY data ./data
COPY public ./public
COPY src ./src
RUN mkdir .data && chown node .data
USER node
EXPOSE 3000
CMD ["node", "src/server.ts"]
