# ─────────────────────────────────────────────────────────────────────────────
#  Dockerfile — تصویر پروداکشن ton-sniper (سازگار با Railway / Fly / هر Docker)
#  همه‌چیز از config.js داخل ایمیج می‌آید؛ تفاوت سرورها فقط با env است
#  (SNIPER_WALLETS برای تقسیم ولت‌ها، PORT برای پنل، RUN_MODE=stream برای ابزار تست).
# ─────────────────────────────────────────────────────────────────────────────
FROM node:22-slim

ENV NODE_ENV=production \
    SNIPER_MODE=production \
    TZ=UTC

WORKDIR /app

# فقط مانیفست‌ها اول کپی می‌شوند تا لایهٔ npm cache بشکند
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && npm cache clean --force

COPY . .

# پوشه‌های runtime (لاگ/فرمان) — روی پلتفرم‌های بدون والیوم هم باید وجود داشته باشند
RUN mkdir -p logs runtime/cmd \
 && chmod +x start.sh stop.sh deploy/railway-entry.sh 2>/dev/null || true

# پنل روی PORT پلتفرم گوش می‌دهد (tools/panel.js: process.env.PORT)
EXPOSE 8899

# entry: watchtower در فورگراند + پنل در پس‌زمینه (هیچ پروسه‌ای nohup نمی‌شود)
CMD ["bash", "deploy/railway-entry.sh"]
