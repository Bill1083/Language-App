"""arq worker: lesson pre-generation, audio pre-caching, feedback analysis,
session summaries and housekeeping crons.

Run with:  arq app.worker.WorkerSettings
"""

import logging

from arq import cron, func

from .logging_setup import setup_logging
from .services import jobs

setup_logging()
log = logging.getLogger("parlo.worker")


async def generate_lesson(ctx, lesson_id: int, force: bool = False) -> str:
    return await jobs.run_generate_lesson(lesson_id, force)


async def repair_japanese(ctx, lesson_ids: list[int]) -> dict:
    return await jobs.run_repair_japanese(lesson_ids)


async def resplit_video(ctx, video_id: int) -> str:
    return await jobs.run_resplit_video(video_id)


async def build_clips(ctx, video_id: int) -> int:
    return await jobs.run_build_clips(video_id)


async def process_video_file(ctx, video_id: int) -> str:
    return await jobs.run_process_video_file(video_id)


async def cleanup_uploads(ctx) -> int:
    return await jobs.run_cleanup_uploads()


async def process_video(ctx, video_id: int) -> str:
    return await jobs.run_process_video(video_id)


async def kanji_hooks(ctx, chars: list[str]) -> int:
    return await jobs.run_kanji_hooks(chars)


async def kanji_art(ctx, chars: list[str], force: bool = False, feedback: str | None = None) -> int:
    return await jobs.run_kanji_art(chars, force, feedback)


async def precache_lesson_audio(ctx, lesson_id: int) -> int:
    return await jobs.run_precache_lesson_audio(lesson_id)


async def pregenerate(ctx, user_id: int, lang: str) -> list[int]:
    return await jobs.run_pregenerate(user_id, lang)


async def analyze_turn(ctx, turn_id: int) -> None:
    await jobs.run_feedback(turn_id)


async def summarize_conversation(ctx, conversation_id: int) -> None:
    await jobs.run_summary(conversation_id)


async def cleanup_recordings(ctx) -> int:
    return await jobs.run_cleanup_recordings()


async def push_reminders(ctx) -> int:
    return await jobs.run_push_reminders()


async def startup(ctx) -> None:
    log.info("worker started")


class WorkerSettings:
    functions = [generate_lesson, precache_lesson_audio, pregenerate, analyze_turn, summarize_conversation,
                 kanji_hooks, func(kanji_art, timeout=3600), func(process_video, timeout=1800),
                 func(process_video_file, timeout=3600), build_clips,
                 func(resplit_video, timeout=1800),
                 func(repair_japanese, timeout=3600)]  # long videos take a while
    cron_jobs = [
        cron(cleanup_recordings, hour={3}, minute={17}),
        cron(cleanup_uploads, hour={3}, minute={27}),
        cron(push_reminders, minute={0}),
    ]
    redis_settings = jobs.redis_settings()
    on_startup = startup
    max_jobs = 8  # mostly waiting on AI APIs; keeps feedback from queueing behind lesson generation
    job_timeout = 300
    keep_result = 3600
    max_tries = 2
