"""LLM Configuration with automatic fallback chain."""

import asyncio
import os
from dotenv import load_dotenv

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
OPENROUTER_API_KEY = os.getenv("OPENAI_API_KEY")

# Single model for every agent on the desk. Groq was removed as a provider:
# its key was never configured here, so the multi-provider ladder only ever
# reached Gemini anyway, while the Groq-specific retry and fallback branches
# stayed in the hot path and made failures harder to read. One provider, one
# model, named in one place.
GEMINI_MODEL = "gemini-3.8-flash"

# Feature flags
# Disable usage of DTI score in decisioning when False
USE_DTI_SCORE = True


def _is_rate_limit_error(exc: Exception) -> bool:
    err_str = str(exc)
    return "429" in err_str or "rate_limit" in err_str.lower() or "Rate limit" in err_str


def normalize_llm_content(response) -> str:
    """Safely extract plain text from any LangChain chat response.

    Gemini (ChatGoogleGenerativeAI) may return `.content` as a list of
    content parts (e.g. [{"type": "text", "text": "..."}]) rather than a
    plain string. Every agent that builds a markdown memo from these
    responses assumes a string, so this flattens either shape into one.
    """
    content = getattr(response, "content", None)
    if content is None:
        return str(response)
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict):
                parts.append(item.get("text") or item.get("content") or "")
            else:
                parts.append(str(item))
        return "".join(parts)
    return str(content)


async def llm_invoke_with_retry(llm, messages, max_retries=3, base_delay=2.0, max_total_wait=20.0):
    """Invoke the model, retrying with backoff when rate-limited (429).

    Gemini is the only provider now, so there is no cross-provider fallback to
    attempt — a 429 means waiting or giving up. Total backoff is therefore
    capped: the previous version could sit in exponential sleeps for a long
    time per call, and with several agents each retrying, a single run stalled
    for minutes with nothing to show for it. Better to surface the limit
    quickly so the stage reports a real failure the officer can act on.
    """
    last_rate_limit_error: Exception | None = None
    waited = 0.0

    for attempt in range(max_retries):
        try:
            return await llm.ainvoke(messages)
        except Exception as e:
            if not _is_rate_limit_error(e):
                raise
            last_rate_limit_error = e
            if attempt >= max_retries - 1:
                break
            delay = min(base_delay * (2 ** attempt), max(0.0, max_total_wait - waited))
            if delay <= 0:
                print(f"  ⏳ Rate limit backoff budget of {max_total_wait:.0f}s is used up, giving up")
                break
            waited += delay
            print(
                f"  ⏳ Gemini rate limited, retrying in {delay:.1f}s "
                f"(attempt {attempt + 1}/{max_retries})"
            )
            await asyncio.sleep(delay)

    raise last_rate_limit_error


# ── Redis LLM Cache ─────────────────────────────────────────────────────────────
def _setup_redis_cache():
    """Connect to Redis using REDIS_URL for LLM response caching."""
    try:
        import redis
        import langchain
        from langchain_community.cache import RedisCache
        redis_url = os.getenv("REDIS_URL")
        if not redis_url:
            print("    No REDIS_URL found in environment; skipping Redis cache.")
            return
        # Use rediss:// scheme to enforce SSL/TLS, no need for separate ssl param
        if not redis_url.startswith('rediss://'):
            redis_url = redis_url.replace('redis://', 'rediss://', 1)
        client = redis.Redis.from_url(redis_url, socket_connect_timeout=5)
        client.ping()
        langchain.llm_cache = RedisCache(redis_=client)
        print("   ✅ Redis LLM Cache connected (cloud)")
    except Exception as e:
        print(f"    ⚠️ Redis cache unavailable ({e.__class__.__name__}: {str(e)[:80]}), running without cache.")

_setup_redis_cache()



def get_master_llm():
    """Conversational agents. Gemini."""
    return _get_llm_with_fallback(temperature=0.4)


def get_extraction_llm():
    """Structured extraction. Gemini at temperature zero."""
    return _get_llm_with_fallback(temperature=0.0)


def get_vision_llm():
    """Document Agent — Gemini for multimodal OCR.

    gemini-2.5-flash was retired for this API key (confirmed via a direct
    API call returning 404 "no longer available to new users, use
    models/gemini-3.8-flash"), so document vision extraction was silently
    failing before that model was pinned.
    """
    from langchain_google_genai import ChatGoogleGenerativeAI
    return ChatGoogleGenerativeAI(
        model=GEMINI_MODEL,
        google_api_key=GEMINI_API_KEY,
        temperature=0.0,
    )




def _build_gemini(temperature: float):
    from langchain_google_genai import ChatGoogleGenerativeAI
    return ChatGoogleGenerativeAI(
        model=GEMINI_MODEL,
        google_api_key=GEMINI_API_KEY,
        temperature=temperature,
    )


def _get_llm_with_fallback(temperature: float = 0.3):
    """Gemini for every agent, with OpenRouter kept only as a backstop.

    Groq used to sit ahead of Gemini here. Its key was never configured, so
    the branch was dead and every call already went to Gemini — while the
    Groq-shaped retry and fallback code around it stayed live and obscured
    what was actually happening on a rate limit. OpenRouter is retained
    because it needs no extra work, but it is only reached if Gemini cannot
    be constructed at all.
    """
    errors = []

    if GEMINI_API_KEY:
        try:
            llm = _build_gemini(temperature)
            print(f"   Using: Gemini ({GEMINI_MODEL})")
            return llm
        except Exception as e:
            errors.append(f"Gemini: {str(e)[:60]}")

    if OPENROUTER_API_KEY:
        try:
            from langchain_openai import ChatOpenAI
            llm = ChatOpenAI(
                model="meta-llama/llama-3.3-70b-instruct:free",
                base_url="https://openrouter.ai/api/v1",
                api_key=OPENROUTER_API_KEY,
                temperature=temperature,
            )
            print("   Using: OpenRouter (llama-3.3-70b)")
            return llm
        except Exception as e:
            errors.append(f"OpenRouter: {str(e)[:60]}")

    # Nothing could be built. Return a Gemini client regardless so the failure
    # surfaces at call time with a provider-specific message, rather than as a
    # None dereference somewhere inside an agent.
    print(f"   No LLM provider could be constructed: {errors}")
    return _build_gemini(temperature)
