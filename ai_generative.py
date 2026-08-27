"""
ai_generative.py
────────────────────────────────────────────────────────────────────
VibeChat's AI backend — real LLM text replies, website reading (like
ChatGPT/Gemini's browsing), AI image generation, and search grounding.

Works fully out of the box, no signup, no API key, no cost:
  • Text + images: free, keyless Pollinations.AI models.
  • Search grounding: DuckDuckGo's HTML endpoint (built to be fetched
    programmatically, unlike Google's results page) with Wikipedia's
    official REST API as a second safety net — so grounding almost
    never comes back empty, and nothing here ever depends on scraping
    a page that's actively trying to block that.

Optional — add your own Google API keys (search "PUT YOUR KEYS HERE")
for higher-accuracy answers/images from Google's actual models:
  1. Gemini + Imagen (same key covers both):
       • Go to https://aistudio.google.com/apikey → Create API key
       • Paste it into GEMINI_API_KEY below
       • Imagen (image generation) needs billing enabled on the
         Google Cloud project behind that key — Gemini text does not.
  2. Google Custom Search (official Google search grounding):
       • API key: Google Cloud Console → APIs & Services → enable
         "Custom Search API" → Credentials → Create API key
       • Search Engine ID (cx): https://programmablesearchengine.google.com/
         → Add → turn ON "Search the entire web" → copy the Search
         Engine ID it gives you
       • Paste both into GOOGLE_SEARCH_API_KEY / GOOGLE_SEARCH_CSE_ID

These are entirely optional and independent of each other — leaving
any of them as its placeholder value just uses the free path above
for that piece. Nothing in this file requires a key to work.

Capabilities:
  1. Conversational replies — the user's question is first searched
     (DuckDuckGo/Wikipedia, or Google Custom Search if configured),
     and the LLM is given those real results as context so its answer
     is grounded in current information rather than pure memory.
  2. Website reading — if the user's message contains a URL, the page
     is fetched, its text extracted, and fed to the LLM as context so
     it answers based on that page (summarize / answer questions
     about it), the way ChatGPT/Gemini browsing does.
  3. Image generation — if the user asks for an image ("generate an
     image of...", "draw...", "create a picture of..."), a reference
     image for the subject is looked up first (Wikipedia, or Google
     Images if configured); its title is fed to the LLM to write a
     richer, more accurate prompt, and a real diffusion model then
     generates the final image, returned as a base64 data URL ready
     to drop straight into a VibeChat image message.

     Honest note on the "reference image": these are text-to-image
     models, not image-to-image — there's no way to feed the reference
     photo's pixels in. Its title is used as descriptive grounding for
     the prompt-writing step instead, which still meaningfully
     improves accuracy for real places, objects, or characters vs.
     guessing blind.

Setup:
    pip install flask flask-cors requests beautifulsoup4

Run:
    python ai_generative.py

Listens on http://localhost:5001
────────────────────────────────────────────────────────────────────
"""

import base64
import json
import os
import re
import time

import requests
from bs4 import BeautifulSoup
from flask import Flask, jsonify, request
from flask_cors import CORS

app = Flask(__name__)
CORS(app)

# ══════════════════════════════════════════════════════════════
#  ANSWER CACHE — "train the AI with the answers"
#  When a question gets a real answer, it's stored on disk. The
#  next time ANY user asks the same (or same-ish — normalized)
#  question, the stored answer is returned instantly instead of
#  calling the AI again. This is what makes repeat questions
#  fast, and keeps them working even if Pollinations is briefly
#  down. Covers text answers, website-read answers, AND images.
# ══════════════════════════════════════════════════════════════
CACHE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ai_cache.json")
_cache = {}


def _load_cache():
    global _cache
    try:
        with open(CACHE_FILE, "r", encoding="utf-8") as f:
            _cache = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        _cache = {}


def _save_cache():
    try:
        with open(CACHE_FILE, "w", encoding="utf-8") as f:
            json.dump(_cache, f, ensure_ascii=False)
    except OSError as e:
        print("Cache save failed:", e)


def _cache_key(message: str) -> str:
    """Normalize so trivial differences ('What is Java?' vs 'what is
    java') still hit the same cached answer."""
    key = re.sub(r"\s+", " ", message.strip().lower())
    return key.strip(" ?!.,")


def cache_get(message: str):
    return _cache.get(_cache_key(message))


def cache_set(message: str, response: dict):
    entry = dict(response)
    entry.pop("cached", None)
    _cache[_cache_key(message)] = entry
    _save_cache()


_load_cache()

# ╔══════════════════════════════════════════════════════════╗
# ║  PUT YOUR KEYS HERE                                      ║
# ╚══════════════════════════════════════════════════════════╝
GEMINI_API_KEY = "YOUR_GEMINI_API_KEY"  # https://aistudio.google.com/apikey

# Model names change over time — if a request starts failing, check
# https://ai.google.dev/gemini-api/docs/models (text) and
# https://ai.google.dev/gemini-api/docs/imagen (images) for current IDs.
GEMINI_TEXT_MODEL = "gemini-2.5-flash"
GEMINI_TEXT_URL = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_TEXT_MODEL}:generateContent"

GEMINI_IMAGE_MODEL = "imagen-3.0-generate-002"
GEMINI_IMAGE_URL = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_IMAGE_MODEL}:predict"

GOOGLE_SEARCH_API_KEY = "YOUR_GOOGLE_SEARCH_API_KEY"  # Google Cloud Console → Custom Search API
GOOGLE_SEARCH_CSE_ID = "YOUR_GOOGLE_CSE_ID"           # programmablesearchengine.google.com
GOOGLE_CUSTOM_SEARCH_URL = "https://www.googleapis.com/customsearch/v1"


def _keys_set(*keys):
    placeholders = {"YOUR_GEMINI_API_KEY", "YOUR_GOOGLE_SEARCH_API_KEY", "YOUR_GOOGLE_CSE_ID"}
    return all(k and k not in placeholders for k in keys)


# ── Free, keyless fallbacks (used automatically if keys above aren't set) ──
TEXT_MODEL_URL = "https://text.pollinations.ai/"
IMAGE_MODEL_URL = "https://image.pollinations.ai/prompt/"
TEXT_CHAT_URL = "https://text.pollinations.ai/openai"

DUCKDUCKGO_HTML_URL = "https://html.duckduckgo.com/html/"
DUCKDUCKGO_INSTANT_URL = "https://api.duckduckgo.com/"
WIKIPEDIA_SUMMARY_URL = "https://en.wikipedia.org/api/rest_v1/page/summary/"
SCRAPE_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}

URL_RE = re.compile(r"https?://\S+")
IMAGE_INTENT_RE = re.compile(
    r"("
    r"\b(generate|create|draw|make|paint|design|render)\b.{0,30}\b(image|picture|photo|art|drawing|painting|logo|illustration|wallpaper)\b"
    r"|\b(image|picture|photo|art)\s+of\b"
    r"|\bgenerate\s+image\b"
    r"|\bai\s+image\b"
    r")",
    re.I,
)


def google_search(query: str, num: int = 4):
    """Search grounding for the LLM. Uses the official Google Custom
    Search JSON API when GOOGLE_SEARCH_API_KEY / GOOGLE_SEARCH_CSE_ID
    are set (most accurate); otherwise uses a zero-setup fallback chain
    (DuckDuckGo, then Wikipedia) that's designed to actually work
    reliably with no key and no signup — unlike scraping Google
    directly, which blocks/rate-limits real-world traffic and was the
    main source of "not working." Returns (results, source) where
    results is a list of {title, link, snippet} dicts (possibly empty)
    and source is a short label naming which one actually answered, or
    None if every option failed."""
    if _keys_set(GOOGLE_SEARCH_API_KEY, GOOGLE_SEARCH_CSE_ID):
        try:
            r = requests.get(
                GOOGLE_CUSTOM_SEARCH_URL,
                params={
                    "key": GOOGLE_SEARCH_API_KEY,
                    "cx": GOOGLE_SEARCH_CSE_ID,
                    "q": query,
                    "num": min(max(num, 1), 10),
                },
                timeout=8,
            )
            if r.status_code == 200:
                items = r.json().get("items", [])
                if items:
                    return [
                        {"title": it.get("title", ""), "link": it.get("link", ""), "snippet": it.get("snippet", "")}
                        for it in items[:num]
                    ], "Google"
            else:
                print("Google Custom Search error:", r.status_code, r.text[:300])
        except requests.RequestException as e:
            print("Google Custom Search request failed:", e)
        # fall through to the free chain below rather than giving up —
        # a misconfigured/rate-limited key shouldn't break the feature

    results = _duckduckgo_search(query, num)
    if results:
        return results, "DuckDuckGo"
    results = _wikipedia_search(query, num)
    if results:
        return results, "Wikipedia"
    return [], None


def _duckduckgo_search(query: str, num: int = 4):
    """Zero-setup web search via DuckDuckGo's HTML endpoint — this
    endpoint is specifically built to serve plain HTML with no
    JavaScript, so it's far more reliable to fetch programmatically
    than Google's results page. Returns [] on any failure."""
    try:
        r = requests.post(
            DUCKDUCKGO_HTML_URL,
            data={"q": query},
            headers=SCRAPE_HEADERS,
            timeout=8,
        )
        r.raise_for_status()
    except requests.RequestException:
        return []

    soup = BeautifulSoup(r.text, "html.parser")
    results = []
    for result in soup.select(".result"):
        a = result.select_one(".result__a")
        if not a or not a.get("href"):
            continue
        link = a["href"]
        title = a.get_text(" ", strip=True)
        snippet_el = result.select_one(".result__snippet")
        snippet = snippet_el.get_text(" ", strip=True)[:300] if snippet_el else ""
        if not title or not link.startswith("http"):
            continue
        results.append({"title": title, "link": link, "snippet": snippet})
        if len(results) >= num:
            break
    return results


def _wikipedia_search(query: str, num: int = 4):
    """Last-resort, zero-setup fallback: Wikipedia's official free
    REST API (no key, generous rate limits, extremely stable). Only
    covers encyclopedic topics, but it's a dependable final safety net
    so grounding almost never comes back completely empty."""
    try:
        r = requests.get(
            "https://en.wikipedia.org/w/api.php",
            params={
                "action": "query",
                "list": "search",
                "srsearch": query,
                "format": "json",
                "srlimit": num,
            },
            headers=SCRAPE_HEADERS,
            timeout=8,
        )
        r.raise_for_status()
        hits = r.json().get("query", {}).get("search", [])
    except (requests.RequestException, ValueError):
        return []

    results = []
    for h in hits[:num]:
        title = h.get("title", "")
        snippet = strip_html(h.get("snippet", ""))[:300]
        link = "https://en.wikipedia.org/wiki/" + title.replace(" ", "_")
        results.append({"title": title, "link": link, "snippet": snippet})
    return results


def google_image_search(query: str):
    """Reference image lookup for the image-generation prompt-writer.
    Uses the official Google Custom Search JSON API (searchType=image)
    when keys are set; otherwise uses Wikipedia's page-summary API,
    which reliably returns a real thumbnail with no key and no signup
    for most well-known subjects. Returns {title, image_url} or None —
    None just means the generator falls back to its own knowledge, it
    never blocks the request."""
    if _keys_set(GOOGLE_SEARCH_API_KEY, GOOGLE_SEARCH_CSE_ID):
        try:
            r = requests.get(
                GOOGLE_CUSTOM_SEARCH_URL,
                params={
                    "key": GOOGLE_SEARCH_API_KEY,
                    "cx": GOOGLE_SEARCH_CSE_ID,
                    "q": query,
                    "searchType": "image",
                    "num": 1,
                },
                timeout=8,
            )
            if r.status_code == 200:
                items = r.json().get("items", [])
                if items:
                    it = items[0]
                    return {"title": it.get("title") or query, "image_url": it.get("link", "")}
            else:
                print("Google Custom Search (image) error:", r.status_code, r.text[:300])
        except requests.RequestException as e:
            print("Google Custom Search (image) request failed:", e)
        # fall through to the free option below rather than giving up

    return _wikipedia_image_reference(query)


def _wikipedia_image_reference(query: str):
    """Zero-setup reference image via Wikipedia's page-summary API."""
    try:
        r = requests.get(
            WIKIPEDIA_SUMMARY_URL + requests.utils.quote(query.replace(" ", "_")),
            headers=SCRAPE_HEADERS,
            timeout=8,
        )
        if r.status_code == 200:
            data = r.json()
            thumb = data.get("thumbnail", {}).get("source")
            if thumb:
                return {"title": data.get("title", query), "image_url": thumb}
    except (requests.RequestException, ValueError):
        pass
    return None


def strip_html(html: str) -> str:
    """Very small, dependency-free HTML → plain text extractor."""
    text = re.sub(r"<script.*?</script>", " ", html, flags=re.S | re.I)
    text = re.sub(r"<style.*?</style>", " ", text, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"&nbsp;|&amp;|&lt;|&gt;|&#\d+;", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def read_website(url: str):
    """Fetch a page and return its visible text (trimmed to keep the
    prompt a reasonable size for the model)."""
    try:
        r = requests.get(url, timeout=8, headers={"User-Agent": "Mozilla/5.0 (VibeChat-AI)"})
        r.raise_for_status()
        return strip_html(r.text)[:4000]
    except requests.RequestException:
        return None


def ask_llm(prompt: str, system: str = None, retries: int = 2):
    """Real generative text reply. Uses Google Gemini when
    GEMINI_API_KEY is set (more accurate, real Google model); falls
    back to the free, keyless Pollinations LLM otherwise."""
    if _keys_set(GEMINI_API_KEY):
        for attempt in range(retries):
            try:
                body = {"contents": [{"role": "user", "parts": [{"text": prompt}]}]}
                if system:
                    body["systemInstruction"] = {"parts": [{"text": system}]}
                r = requests.post(
                    GEMINI_TEXT_URL,
                    params={"key": GEMINI_API_KEY},
                    json=body,
                    timeout=35,
                )
                if r.status_code == 200:
                    data = r.json()
                    parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                    reply = "".join(p.get("text", "") for p in parts).strip()
                    if reply:
                        return reply
                else:
                    print("Gemini text error:", r.status_code, r.text[:300])
            except (requests.RequestException, ValueError, KeyError, IndexError) as e:
                print("Gemini text request failed:", e)
        return None  # key is configured but every attempt failed — don't silently swap providers

    # Fallback: free, keyless Pollinations LLM (used only if GEMINI_API_KEY isn't set)
    messages = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})

    for attempt in range(retries):
        try:
            r = requests.post(
                TEXT_CHAT_URL,
                json={"model": "openai", "messages": messages},
                timeout=18,
            )
            if r.status_code == 200:
                data = r.json()
                reply = data.get("choices", [{}])[0].get("message", {}).get("content", "").strip()
                if reply:
                    return reply
        except (requests.RequestException, ValueError, KeyError, IndexError):
            pass  # try again / fall through to GET fallback below

    # Fallback: legacy simple GET endpoint
    try:
        full_prompt = (system + "\n\n" + prompt) if system else prompt
        r = requests.get(
            TEXT_MODEL_URL + requests.utils.quote(full_prompt),
            params={"model": "openai"},
            timeout=15,
        )
        if r.status_code == 200 and r.text.strip():
            return r.text.strip()
    except requests.RequestException:
        pass

    return None


def generate_image_data_url(prompt: str, retries: int = 1):
    """Real generative image. Uses Google Imagen when GEMINI_API_KEY
    is set (more accurate, real Google model — note Imagen requires
    billing enabled on that Google Cloud project); falls back to the
    free, keyless Pollinations diffusion model otherwise. Returns a
    base64 data: URL — the same format VibeChat's camera/file-share
    already uses for image messages.

    retries defaults to 1 (not 2): image generation is inherently
    slow (20-30s is normal for a real, successful request), so a
    failed attempt is usually a dead/overloaded endpoint rather than
    bad luck — retrying just doubles the wait for the same result.
    """
    if _keys_set(GEMINI_API_KEY):
        for attempt in range(retries):
            try:
                body = {"instances": [{"prompt": prompt}], "parameters": {"sampleCount": 1}}
                r = requests.post(
                    GEMINI_IMAGE_URL,
                    params={"key": GEMINI_API_KEY},
                    json=body,
                    timeout=35,
                )
                if r.status_code == 200:
                    preds = r.json().get("predictions", [])
                    if preds and preds[0].get("bytesBase64Encoded"):
                        mime = preds[0].get("mimeType", "image/png")
                        return f"data:{mime};base64,{preds[0]['bytesBase64Encoded']}"
                else:
                    print("Imagen error:", r.status_code, r.text[:300])
            except (requests.RequestException, ValueError, KeyError, IndexError) as e:
                print("Imagen request failed:", e)
        return None  # key is configured but every attempt failed — don't silently swap providers

    # Fallback: free, keyless Pollinations diffusion model (used only if GEMINI_API_KEY isn't set)
    for attempt in range(retries):
        try:
            seed = int(time.time()) + attempt
            url = (
                IMAGE_MODEL_URL
                + requests.utils.quote(prompt)
                + f"?width=768&height=768&seed={seed}&nologo=true"
            )
            r = requests.get(url, timeout=35)
            if r.status_code == 200 and r.headers.get("content-type", "").startswith("image"):
                b64 = base64.b64encode(r.content).decode("ascii")
                mime = r.headers.get("content-type", "image/jpeg")
                return f"data:{mime};base64,{b64}"
        except requests.RequestException:
            pass
    return None


@app.route("/chat", methods=["POST"])
def chat():
    data = request.get_json(force=True, silent=True) or {}
    message = (data.get("message") or "").strip()
    if not message:
        return jsonify({"error": "No message provided"}), 400

    # ── 0) Cached answer? Return instantly — no network calls at all. ──
    cached = cache_get(message)
    if cached:
        result = dict(cached)
        result["cached"] = True
        return jsonify(result)

    # ── 1) Image-generation intent ──
    if IMAGE_INTENT_RE.search(message):
        subject = IMAGE_INTENT_RE.sub("", message).strip(" :,.-") or message
        # Strip leftover connector words the intent regex doesn't fully
        # consume (e.g. "draw an image of the eiffel tower" -> still left
        # with "of the eiffel tower" before this) — raw leftovers like this
        # were a real cause of wrong/generic images.
        subject = re.sub(r"^(of|for|about)\s+", "", subject, flags=re.I).strip(" :,.-") or message

        # Search for a real reference of the subject, and use its title
        # as grounding so the generated image is more accurate to the
        # real thing. Kept fast and best-effort — if it's slow or fails,
        # image generation still proceeds without it.
        ref = google_image_search(subject)

        # Run the subject through the LLM once (no retries — this is a
        # prompt-quality nice-to-have, not essential) to produce a
        # well-formed diffusion prompt. If this is slow/unavailable, we
        # fall straight back to the raw subject rather than waiting.
        if ref:
            grounding = (
                f"A real reference image was found for this subject, titled: "
                f"\"{ref['title']}\". Use that reference as grounding for what "
                f"this subject actually looks like."
            )
        else:
            grounding = (
                "No reference image was found, so rely on your own accurate "
                "knowledge of what this subject really looks like — don't "
                "invent unrelated details or change what the subject is."
            )

        enhanced = ask_llm(
            f"A user wants an AI-generated image of: \"{subject}\".\n{grounding}\n\n"
            f"Write ONE single-line, richly detailed prompt (30-60 words, "
            f"comma-separated visual descriptors covering subject, composition, "
            f"lighting, color palette, and style) for a text-to-image diffusion "
            f"model. Stay strictly faithful to the subject asked for. Reply with "
            f"ONLY the prompt text, nothing else, no quotes.",
            retries=1,
        )
        final_prompt = enhanced.strip().strip('"') if enhanced else subject

        data_url = generate_image_data_url(final_prompt)
        if data_url:
            caption = subject if not ref else f"{subject} (ref: {ref['title'][:60]})"
            result = {"type": "image", "image_data": data_url, "caption": caption}
            cache_set(message, result)
            return jsonify(result)
        return jsonify({"error": "Image generation failed — try again"}), 502

    # ── 2) Website-reading intent (message contains a URL) ──
    url_match = URL_RE.search(message)
    if url_match:
        url = url_match.group(0)
        page_text = read_website(url)
        if page_text:
            question = message.replace(url, "").strip(" :,.-") or "Summarize this page"
            reply = ask_llm(
                f"Based on this webpage content, answer the user's request clearly and "
                f"in enough depth to actually be useful — a few sentences for a simple "
                f"question, more if they asked for a summary or explanation.\n\n"
                f"Page content:\n{page_text}\n\nUser request: {question}",
                retries=1,
            )
            if reply:
                result = {"type": "text", "reply": reply, "grounded": True, "source": "the linked page"}
                cache_set(message, result)
                return jsonify(result)
        return jsonify({"error": "Couldn't read that website — check the link and try again"}), 502

    # ── 3) General conversational reply, grounded with a web search ──
    search_results, search_source = google_search(message)

    if search_results:
        context = "\n\n".join(
            f"{i+1}. {r['title']}\n{r['snippet']}\nSource: {r['link']}"
            for i, r in enumerate(search_results)
        )
        reply = ask_llm(
            f"Live web search results for the user's question are below. Use them to "
            f"answer accurately and currently — don't rely only on what you already "
            f"knew if the results add or update information.\n\n"
            f"Search results:\n{context}\n\nUser's question: {message}",
            system=(
                "You are VibeChat AI, a knowledgeable and helpful assistant inside a chat app "
                "with live web search access. Match your answer's length to the question: "
                "for simple factual questions give a clear, direct answer in 1-4 sentences. "
                "For complex questions give a thorough, well-structured answer — short "
                "paragraphs or bullet points where that helps. Weave in what the search "
                "results say naturally, in your own words; you can mention a source name in "
                "passing if useful, but don't dump raw links or a numbered source list. Be "
                "accurate; if the results don't answer it, say so instead of guessing."
            ),
            retries=1,
        )
        if reply:
            # "grounded"/"source" let the frontend honestly show whether this
            # answer used live search (and which one) — never fabricated.
            result = {"type": "text", "reply": reply, "grounded": True, "source": search_source}
            cache_set(message, result)
            return jsonify(result)

    # No search results (blocked/parsing failed) or the LLM call failed on
    # the grounded attempt — fall back to a plain, ungrounded LLM answer so
    # the feature degrades gracefully instead of hard-failing.
    reply = ask_llm(
        message,
        system=(
            "You are VibeChat AI, a knowledgeable and helpful assistant inside a chat app. "
            "Match your answer's length to the question: for simple factual questions "
            "('what is X', greetings, quick lookups) give a clear, direct answer in 1-4 "
            "sentences. For complex questions (explain in depth, compare, how does X work, "
            "step-by-step help, coding, analysis) give a thorough, well-structured answer — "
            "use short paragraphs or bullet points where that helps clarity, the way Gemini "
            "or ChatGPT would. Be accurate; if you're unsure, say so instead of guessing."
        ),
        retries=1,
    )
    if reply:
        result = {"type": "text", "reply": reply, "grounded": False}
        cache_set(message, result)
        return jsonify(result)

    return jsonify({"error": "AI service unavailable — try again in a moment"}), 502


# ══════════════════════════════════════════════════════════════
#  🌍 UNIVERSAL TRANSLATOR
#  Translates one message into the reader's chosen language. Called
#  on-demand per message (the 🌐 icon on a chat bubble), not
#  automatically on every message — that keeps it fast and cheap,
#  and means it only ever runs on messages someone actually wants
#  translated.
# ══════════════════════════════════════════════════════════════
@app.route("/translate", methods=["POST"])
def translate():
    data = request.get_json(force=True, silent=True) or {}
    text = (data.get("text") or "").strip()
    target_lang = (data.get("target_lang") or "").strip()
    if not text or not target_lang:
        return jsonify({"error": "text and target_lang are required"}), 400

    cache_k = f"translate::{target_lang}::{text}"
    cached = cache_get(cache_k)
    if cached:
        result = dict(cached)
        result["cached"] = True
        return jsonify(result)

    reply = ask_llm(
        f"Translate the following message into {target_lang}. Reply with ONLY the "
        f"translation, nothing else — no quotes, no explanation, no original text.\n\n"
        f"Message: {text}",
        retries=1,
    )
    if reply:
        result = {"translated": reply, "target_lang": target_lang}
        cache_set(cache_k, result)
        return jsonify(result)

    return jsonify({"error": "Translation unavailable — try again in a moment"}), 502


# ══════════════════════════════════════════════════════════════
#  🧠 MOOD & COMMUNICATION ASSISTANT
#  Checked right before a message is sent (not while typing, to
#  avoid firing on every keystroke). Flags a harsh/aggressive tone
#  and offers a softer rewrite — the user still chooses whether to
#  use it or send their original message as-is.
# ══════════════════════════════════════════════════════════════
@app.route("/tone_check", methods=["POST"])
def tone_check():
    data = request.get_json(force=True, silent=True) or {}
    text = (data.get("text") or "").strip()
    if not text:
        return jsonify({"error": "No text provided"}), 400

    # Skip the AI call entirely for very short messages — "ok", "lol",
    # "on my way" etc never need a tone check, and this keeps normal
    # fast chatting from ever feeling slowed down.
    if len(text.split()) < 4:
        return jsonify({"mood": "neutral", "flagged": False})

    reply = ask_llm(
        f"Analyze the tone of this chat message: \"{text}\"\n\n"
        f"Reply with EXACTLY this format, nothing else:\n"
        f"MOOD: <one word — happy, angry, sad, formal, neutral, or aggressive>\n"
        f"FLAGGED: <yes if this could come across as harsh/aggressive/hurtful and a "
        f"softer version might land better, otherwise no>\n"
        f"SUGGESTION: <if flagged yes, a politer rewrite of the SAME message that "
        f"keeps the same meaning; if flagged no, just repeat the original message>",
        retries=1,
    )
    if not reply:
        # Fail open — never block sending a message just because the
        # tone checker itself is unreachable.
        return jsonify({"mood": "neutral", "flagged": False})

    mood_m = re.search(r"MOOD:\s*(\w+)", reply, re.I)
    flagged_m = re.search(r"FLAGGED:\s*(yes|no)", reply, re.I)
    suggestion_m = re.search(r"SUGGESTION:\s*(.+)", reply, re.I | re.S)

    return jsonify({
        "mood": (mood_m.group(1).lower() if mood_m else "neutral"),
        "flagged": bool(flagged_m and flagged_m.group(1).lower() == "yes"),
        "suggestion": (suggestion_m.group(1).strip() if suggestion_m else None),
    })


# ══════════════════════════════════════════════════════════════
#  🚨 SCAM & CYBER-SAFETY SCANNER
#  Runs on incoming messages that contain a link. Fast rule-based
#  checks catch the obvious red flags instantly with no network
#  call; the LLM is only used as a second opinion for links that
#  pass the rule-based check but still warrant a closer look
#  (kept optional/best-effort — a slow or unreachable AI call never
#  blocks a message from displaying).
# ══════════════════════════════════════════════════════════════
SUSPICIOUS_TLDS = {".zip", ".mov", ".xyz", ".top", ".click", ".loan", ".work", ".gq", ".tk", ".ml"}
URGENCY_WORDS = re.compile(
    r"\b(verify your account|act now|urgent action|suspended|click here immediately|"
    r"claim your prize|you.?ve won|limited time|confirm your password|update your billing|"
    r"unusual activity detected)\b",
    re.I,
)
IP_URL_RE = re.compile(r"https?://\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}")
SHORTENER_RE = re.compile(r"https?://(bit\.ly|tinyurl\.com|t\.co|goo\.gl|is\.gd|ow\.ly|buff\.ly)/", re.I)


def rule_based_scan(text: str, url: str):
    reasons = []
    if IP_URL_RE.search(url):
        reasons.append("the link uses a raw IP address instead of a domain name")
    if SHORTENER_RE.search(url):
        reasons.append("the link is a shortened URL, which can hide the real destination")
    for tld in SUSPICIOUS_TLDS:
        if url.lower().split("?")[0].endswith(tld):
            reasons.append(f"the link uses the \"{tld}\" domain ending, often used in scam links")
            break
    if URGENCY_WORDS.search(text):
        reasons.append("the message uses urgent/threatening language commonly used in phishing")
    if re.search(r"@.*@|https?://[^/]*@", url):
        reasons.append("the link contains an \"@\" symbol, a common trick to disguise the real destination")
    return reasons


@app.route("/scan_safety", methods=["POST"])
def scan_safety():
    data = request.get_json(force=True, silent=True) or {}
    text = (data.get("text") or "").strip()
    if not text:
        return jsonify({"error": "No text provided"}), 400

    url_match = URL_RE.search(text)
    if not url_match:
        return jsonify({"risky": False})

    url = url_match.group(0)
    reasons = rule_based_scan(text, url)

    if reasons:
        # Already clearly suspicious from fast rule-based checks alone —
        # no need to spend an AI call confirming what's already obvious.
        return jsonify({"risky": True, "reasons": reasons, "source": "pattern check"})

    # Didn't trip any rule-based flag — ask the AI for a second opinion,
    # but only as a nice-to-have; never block on it.
    reply = ask_llm(
        f"A chat message contains this link: {url}\nFull message: \"{text}\"\n\n"
        f"Could this plausibly be a phishing/scam attempt? Reply with EXACTLY:\n"
        f"RISKY: <yes or no>\nREASON: <one short sentence why, or \"none\" if not risky>",
        retries=1,
    )
    if reply:
        risky_m = re.search(r"RISKY:\s*(yes|no)", reply, re.I)
        reason_m = re.search(r"REASON:\s*(.+)", reply, re.I)
        if risky_m and risky_m.group(1).lower() == "yes":
            reason = reason_m.group(1).strip() if reason_m else "flagged as potentially suspicious"
            return jsonify({"risky": True, "reasons": [reason], "source": "AI check"})

    return jsonify({"risky": False})


# ══════════════════════════════════════════════════════════════
#  📝 "CATCH ME UP" — summarizes a batch of unread messages so you
#  don't have to scroll through all of them.
# ══════════════════════════════════════════════════════════════
@app.route("/summarize", methods=["POST"])
def summarize():
    data = request.get_json(force=True, silent=True) or {}
    messages = data.get("messages") or []
    if not messages:
        return jsonify({"error": "No messages provided"}), 400

    # messages: [{from, text}, ...] — cap it so a huge unread backlog
    # doesn't blow the prompt up; the most recent ~150 messages is
    # already more context than a useful summary needs.
    trimmed = messages[-150:]
    transcript = "\n".join(f"{m.get('from', '?')}: {m.get('text', '')}" for m in trimmed)

    reply = ask_llm(
        f"Here is a batch of {len(trimmed)} unread chat messages, oldest first:\n\n"
        f"{transcript}\n\n"
        f"Write a short \"catch me up\" summary — the key points, decisions, or "
        f"questions someone would actually need to know, as a few bullet points. "
        f"Skip small talk and filler. If nothing substantive happened, say so briefly.",
        retries=1,
    )
    if reply:
        return jsonify({"summary": reply, "message_count": len(trimmed)})

    return jsonify({"error": "Summary unavailable — try again in a moment"}), 502


@app.route("/health")
def health():
    """Checks BOTH that this server is up AND that it can actually
    reach the AI model — hit this in a browser to tell the two
    failure modes apart. Also shows how many answers are cached."""
    test_reply = ask_llm("Reply with exactly: OK", retries=1)
    return jsonify({
        "status": "ok",
        "model_reachable": bool(test_reply),
        "model_sample_reply": test_reply,
        "cached_answers": len(_cache),
    })


if __name__ == "__main__":
    print("🧠 VibeChat Generative AI running at http://localhost:5001")
    print("   POST /chat  { \"message\": \"...\" }")
    app.run(host="0.0.0.0", port=5001, debug=False)
