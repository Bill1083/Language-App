"""One-time password reset links, created by an admin and sent to the user by hand.

Only the token's SHA-256 is kept, in Redis with a 24-hour expiry. There is one key per
user, so making a new link cancels the previous one.
"""

import hmac

from ..redis_client import get_redis
from ..security import new_token, token_hash

RESET_TTL_S = 24 * 3600


def _key(user_id: int) -> str:
    return f"pwreset:{user_id}"


async def create_reset_token(user_id: int) -> str:
    token = f"{user_id}.{new_token()}"
    await get_redis().set(_key(user_id), token_hash(token), ex=RESET_TTL_S)
    return token


async def consume_reset_token(token: str) -> int | None:
    """The user the token belongs to, or None. A valid token works once; a wrong guess leaves it alone."""
    prefix = token.split(".", 1)[0]
    if not (prefix.isascii() and prefix.isdigit()):
        return None
    user_id = int(prefix)
    stored = await get_redis().get(_key(user_id))
    if not stored or not hmac.compare_digest(stored, token_hash(token)):
        return None
    # delete() reports 1 to only one of two simultaneous requests
    return user_id if await get_redis().delete(_key(user_id)) else None


async def cancel_reset_token(user_id: int) -> None:
    await get_redis().delete(_key(user_id))
