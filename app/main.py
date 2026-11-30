"""Entrypoint: configure logging, open storage, run the bot."""

from __future__ import annotations

import asyncio
import logging
import signal
import sys

from app.bot.build import ALLOWED_UPDATES, build_application
from app.config import ConfigError, Settings
from app.db import Database


def configure_logging(level: str) -> None:
    logging.basicConfig(
        level=getattr(logging, level, logging.INFO),
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("telegram.ext").setLevel(logging.INFO)


async def run() -> int:
    try:
        settings = Settings.from_env()
    except ConfigError as exc:
        print(f"configuration error: {exc}", file=sys.stderr)
        return 2

    configure_logging(settings.log_level)
    db = Database(settings.database_path)
    await db.connect()

    application = build_application(settings, db)
    stop = asyncio.Event()

    def request_stop(*_args) -> None:
        stop.set()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, request_stop)
        except NotImplementedError:
            pass

    try:
        async with application:
            await application.start()
            await application.updater.start_polling(allowed_updates=ALLOWED_UPDATES)
            await stop.wait()
            await application.updater.stop()
            await application.stop()
    finally:
        services = application.bot_data.get("services")
        if services is not None:
            await services.ephemeral.aclose()
        await db.close()
    return 0


def main() -> None:
    raise SystemExit(asyncio.run(run()))


if __name__ == "__main__":
    main()
