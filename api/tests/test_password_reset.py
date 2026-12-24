import pytest

from app.services import password_reset as pr


class FakeRedis:
    def __init__(self):
        self.data, self.ttl = {}, {}

    async def set(self, key, value, ex=None):
        self.data[key], self.ttl[key] = value, ex

    async def get(self, key):
        return self.data.get(key)

    async def delete(self, key):
        return int(self.data.pop(key, None) is not None)


@pytest.fixture
def redis(monkeypatch):
    fake = FakeRedis()
    monkeypatch.setattr(pr, "get_redis", lambda: fake)
    return fake


async def test_link_works_once_and_expires(redis):
    token = await pr.create_reset_token(7)
    assert redis.ttl["pwreset:7"] == 24 * 3600
    assert token not in redis.data.values()  # only the hash is stored
    assert await pr.consume_reset_token(token) == 7
    assert await pr.consume_reset_token(token) is None


async def test_wrong_tokens_fail_without_using_up_the_link(redis):
    token = await pr.create_reset_token(7)
    for bad in ("", "7", "7.guess", "8." + token.split(".", 1)[1], "x.y", "²." + token.split(".", 1)[1]):
        assert await pr.consume_reset_token(bad) is None
    assert await pr.consume_reset_token(token) == 7


async def test_new_link_or_cancel_kills_the_old_one(redis):
    old, new = await pr.create_reset_token(7), await pr.create_reset_token(7)
    assert await pr.consume_reset_token(old) is None
    await pr.cancel_reset_token(7)
    assert await pr.consume_reset_token(new) is None
