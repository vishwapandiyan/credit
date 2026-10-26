"""LLM Configuration with automatic fallback chain."""

import asyncio
import os
from dotenv import load_dotenv

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
OPENROUTER_API_KEY = os.getenv("OPENAI_API_KEY")

# Feature flags
# Disable usage of DTI score in decisioning when False
USE_DTI_SCORE = True


def _is_rate_limit_error(exc: Exception) -> bool:
    err_str = str(exc)
    return "429" in err_str or "rate_limit" in err_str.lower() or "Rate limit" in err_str


def normalize_llm_content(response) -> str:
    """Safely extract plain text from any LangChain chat response.

    Different providers shape `.content` differently: Groq/OpenAI-style
    models return a plain string, but Gemini (ChatGoogleGenerativeAI) can
    return a list of content parts (e.g. [{"type": "text", "text": "..."}])
    instead. Every agent that builds a markdown memo from these responses
    assumes a plain string, so this normalizes either shape into one - this
    matters now that Groq rate-limit fallback can genuinely hand a Gemini
    response to code that previously only ever saw Groq's string content.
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


def _gemini_fallback_llm(source_llm) -> "object | None":
    """Build a Gemini client matching the temperature of the LLM that just
    hit a rate limit, so a mid-pipeline provider switch doesn't change the
    agent's intended behavior - only which provider answers the call.
    """
    if not GEMINI_API_KEY:
        return None
    try:
        from langchain_google_genai import ChatGoogleGenerativeAI
        temperature = getattr(source_llm, "temperature", 0.3)
        return ChatGoogleGenerativeAI(
            model="gemini-3.8-flash",
            google_api_key=GEMINI_API_KEY,
            temperature=temperature,
        )
    except Exception:
        return None


async def llm_invoke_with_retry(llm, messages, max_retries=3, base_delay=1.5):
    """Invoke LLM with exponential backoff retry for rate limits (429).

    Groq is the default first choice (fast, generous free tier for normal
    use). If Groq is rate-limited and retries are exhausted, this falls back
    to Gemini (configured in the environment) for this call only, rather than
    failing the agent's analysis outright. Groq remains the first choice for
    every subsequent call - this is a per-call fallback, not a permanent
    provider switch.
    """
    is_groq = llm.__class__.__name__ == "ChatGroq"
    last_rate_limit_error: Exception | None = None

    for attempt in range(max_retries):
        try:
            return await llm.ainvoke(messages)
        except Exception as e:
            if _is_rate_limit_error(e):
                last_rate_limit_error = e
                if attempt < max_retries - 1:
                    delay = base_delay * (2 ** attempt)
                    print(f"  ⏳ Rate limited, retrying in {delay:.1f}s (attempt {attempt + 1}/{max_retries})")
                    await asyncio.sleep(delay)
                    continue
            else:
                raise

    # Retries on the original provider are exhausted due to rate limiting.
    # If this was Groq and a Gemini key is configured, fall back to Gemini
    # for this call instead of giving up.
    if is_groq and last_rate_limit_error is not None:
        fallback = _gemini_fallback_llm(llm)
        if fallback is not None:
            print("  🔁 Groq rate limit exhausted, falling back to Gemini for this call")
            try:
                return await fallback.ainvoke(messages)
            except Exception as fallback_exc:
                print(f"  ⚠️ Gemini fallback also failed: {fallback_exc.__class__.__name__}: {str(fallback_exc)[:120]}")
                raise last_rate_limit_error from fallback_exc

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
    """Sales/Advisor Agent — tries Gemini → Groq → OpenRouter."""
    return _get_llm_with_fallback(temperature=0.4)


def get_extraction_llm():
    """Registration Agent — tries Groq (fast) → Gemini."""
    return _get_llm_with_fallback(temperature=0.0)


def get_vision_llm():
    """Document Agent — Gemini 3.8 Flash for multimodal OCR.

    gemini-2.5-flash was retired for this API key (confirmed via a direct
    API call returning 404 "no longer available to new users, use
    models/gemini-3.8-flash"), so document vision extraction was silently
    failing before this fix.
    """
    from langchain_google_genai import ChatGoogleGenerativeAI
    return ChatGoogleGenerativeAI(
        model="gemini-3.8-flash",
        google_api_key=GEMINI_API_KEY,
        temperature=0.0
    )




def _get_llm_with_fallback(temperature: float = 0.3):
    """Try multiple providers in order until one works."""
    errors = []

    # Try 1: Groq (fastest, 30 RPM limit)
    if GROQ_API_KEY:
        try:
            from langchain_groq import ChatGroq
            llm = ChatGroq(
                model="openai/gpt-oss-20b",
                groq_api_key=GROQ_API_KEY,
                temperature=temperature
            )
            print("   Using: Groq (gpt-oss-20b)")
            return llm
        except Exception as e:
            errors.append(f"Groq: {str(e)[:60]}")

    # Try 2: Gemini
    if GEMINI_API_KEY:
        try:
            from langchain_google_genai import ChatGoogleGenerativeAI
            llm = ChatGoogleGenerativeAI(
                model="gemini-3.8-flash",
                google_api_key=GEMINI_API_KEY,
                temperature=temperature
            )
            print("   Using: Gemini (3.8-flash)")
            return llm
        except Exception as e:
            errors.append(f"Gemini: {str(e)[:60]}")

    # Try 3: OpenRouter
    if OPENROUTER_API_KEY:
        try:
            from langchain_openai import ChatOpenAI
            llm = ChatOpenAI(
                model="meta-llama/llama-3.3-70b-instruct:free",
                base_url="https://openrouter.ai/api/v1",
                api_key=OPENROUTER_API_KEY,
                temperature=temperature
            )
            print("   Using: OpenRouter (llama-3.3-70b)")
            return llm
        except Exception as e:
            errors.append(f"OpenRouter: {str(e)[:60]}")

    # All failed — return Groq anyway (will error at call time with clear message)
    print(f"   All LLM providers failed: {errors}")
    from langchain_groq import ChatGroq
    return ChatGroq(model="openai/gpt-oss-20b", groq_api_key=GROQ_API_KEY or "missing", temperature=temperature)
