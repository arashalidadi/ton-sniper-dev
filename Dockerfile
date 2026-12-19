# ─────────────────────────────────────────────────────────────────────────────
#  Dockerfile — تصویر پروداکشن ton-sniper (Railway / Render / Fly / Koyeb / VPS)
#
#  config.js سکرت است و در گیت نیست. یکی از این دو را بده:
#    • متغیر محیطی SNIPER_CONFIG_B64  = خروجی  `node tools/prepare-config.js --print-b64`
#    • یا mount/COPY کردن config.js (برای VPS: docker-compose با volume)
#  اگر هیچ‌کدام نباشد، تصویر با «صفر ولت» بالا می‌آید (پنل و /healthz کار می‌کنند).
# ─────────────────────────────────────────────────────────────────────────────
FROM node:22-slim

ENV NODE_ENV=production \
    SNIPER_MODE=production \
    TZ=UTC \
    PORT=8899

WORKDIR /app

# ۱) فقط مانیفست‌ها → لایهٔ npm cache
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# ۲) کد
COPY . .

# ۳) پوشه‌های runtime + مالکیت برای کاربر غیر-root
RUN mkdir -p logs runtime/cmd \
 && chown -R node:node /app \
 && chmod +x deploy/serve.sh deploy/railway-entry.sh deploy/ctl.sh deploy/install.sh 2>/dev/null || true

USER node

EXPOSE 8899

# ۴) سلامت کانتینر (بدون curl — نود خودش می‌پرسد)
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8899)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# ۵) ورود: prepare-config → پنل (پس‌زمینه، روی $PORT) → واتچ‌تاور (فورگراند)
CMD ["bash", "deploy/railway-entry.sh"]
