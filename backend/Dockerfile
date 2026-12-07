# Stage 1: Install production dependencies
FROM node:24-alpine AS dependencies

WORKDIR /app

COPY package*.json ./

RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# Stage 2: Production runtime
FROM node:24-alpine

ENV NODE_ENV=production
ENV PORT=3001

WORKDIR /app

# Upgrade zlib before switching to the non-root user
RUN apk upgrade --no-cache zlib

# Remove npm CLI from the production runtime
RUN rm -rf /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx

# Copy production dependencies
COPY --from=dependencies --chown=node:node /app/node_modules ./node_modules

# Copy only runtime application files
COPY --chown=node:node app.js server.js ./
COPY --from=dependencies --chown=node:node /app/package.json ./package.json
COPY --chown=node:node config/ ./config/
COPY --chown=node:node controllers/ ./controllers/
COPY --chown=node:node middleware/ ./middleware/
COPY --chown=node:node models/ ./models/
COPY --chown=node:node routes/ ./routes/
COPY --chown=node:node services/ ./services/
COPY --chown=node:node templates/ ./templates/
COPY --chown=node:node uploads/ ./uploads/
COPY --chown=node:node utils/ ./utils/

# Ensure application files are readable
RUN chmod -R a+rX /app

# Run as non-root user
USER node

EXPOSE 3001

CMD ["node", "server.js"]
