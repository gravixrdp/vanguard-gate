FROM python:3.12-slim AS runtime

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /srv/bot

COPY pyproject.toml README.md ./
COPY app ./app
RUN pip install --no-cache-dir .

RUN useradd --create-home --uid 10001 bot && \
    mkdir -p /srv/bot/data && \
    chown -R bot:bot /srv/bot
USER bot

VOLUME ["/srv/bot/data"]
CMD ["python", "-m", "app.main"]
