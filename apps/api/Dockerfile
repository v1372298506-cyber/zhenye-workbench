FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/package.json
RUN npm install
COPY apps/api apps/api
RUN npm run prisma:generate --workspace=@zhenyan/api && npm run build --workspace=@zhenyan/api
CMD ["node","apps/api/dist/main.js"]

