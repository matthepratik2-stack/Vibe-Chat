VibeChat AI — Setup
===============================================
The AI is now consolidated into just two files:
  ai_generative.py  — the entire Python AI backend (one file)
  index-1.html       — the entire chat app, INCLUDING the AI frontend
                        (the 🤖 quick-ask modal and the full AI tab are
                        both defined inline here now — no separate
                        AIExplainer.jsx file anymore)

Works fully out of the box — no signup, no API key, no cost. Just:

1. Install dependencies (one time):
     pip install flask flask-cors requests beautifulsoup4

2. Run EVERYTHING with one command — pick whichever you have installed:

     python start.py        (needs Python — which you already have,
                              since the AI backend itself is Python)
   or
     node start.js          (needs Node.js instead — does the exact
                              same job, just written in JS)

   Either one automatically:
     - starts ai_generative.py (the AI backend) on http://localhost:5001
     - serves the app on http://localhost:8000
     - opens index-1.html in your default browser

   IMPORTANT — a webpage can never launch a local program by itself
   (every browser blocks that, for security — it's not specific to
   this app, and splitting the frontend into more files doesn't
   change it either). So opening index-1.html directly by
   double-clicking it will NOT start the AI backend. start.py /
   start.js are the one thing you run — either starts
   ai_generative.py for you AND opens the page, together,
   every time.

3. In the chat, tap the 🤖 icon, and either:
     - ask it anything ("explain recursion") — it searches the web for
       the question first, feeds those results to the AI as context,
       and sends the grounded answer as a text reply (falls back to a
       plain AI answer if search can't be reached for any reason)
     - paste a link ("summarize https://...") — it reads that page
       and replies based on it
     - ask for an image ("draw a sunset over mountains") — it looks up
       a reference for the subject first, uses that to write a more
       accurate prompt, then generates a real AI image and sends it
       as a photo message

The SAME AI logic is used in two places in the app — the 🤖 icon next
to the message box (sends the answer to whoever you're chatting with)
and the "AI" tab in the bottom nav (a private assistant chat, plus
app commands like "call [name]" or "send [msg] to [name]").

How the "no API key" reliability works:
- Text + images come from Pollinations.AI's free, keyless public API —
  real hosted models, no signup, no cost. This isn't a model trained
  from scratch in this file (that needs serious compute); it's real
  generative AI reached over a free API.
- Search grounding uses DuckDuckGo's HTML endpoint first (built to be
  fetched programmatically, unlike Google's results page, which
  actively blocks/rate-limits that kind of traffic — that mismatch was
  the actual cause of earlier "not working" reports). If DuckDuckGo
  ever has an off day, it automatically falls back to Wikipedia's
  official REST API as a second safety net. If BOTH are somehow down,
  the AI still answers from its own knowledge instead of failing —
  grounding is a bonus, never a requirement.
- Image reference lookups use Wikipedia's page-summary API, which
  reliably returns a real thumbnail for most well-known subjects with
  no key needed.
- None of this needs any setup. It just works.

Optional — want higher accuracy from Google's own models instead?
  You can add your own free/paid Google API keys in ai_generative.py
  (search for "PUT YOUR KEYS HERE") to use Gemini for text, Imagen for
  images, and the official Google Custom Search API for grounding.
  This is entirely optional, and each key is independent — leaving any
  of them blank just keeps using the free path above for that piece.
  Details are in the comments at the top of ai_generative.py.

- Press Ctrl+C in the terminal running start.py to stop both servers.

Troubleshooting "Can't reach the AI server":
- This means the browser tab couldn't even connect to
  http://localhost:5001 — almost always because ai_generative.py
  isn't running. Start it (or run start.py) and try again.
- To check the server is BOTH running AND able to reach the AI
  model, visit http://localhost:5001/health in a browser. It
  returns {"model_reachable": true, ...} if everything's working, or
  {"model_reachable": false} if the server is up but the model itself
  is unreachable/rate-limited — wait a moment and retry.

Answer cache ("training" the AI with past answers):
- Every real answer (text, website-read, or image) is saved to
  ai_cache.json next to ai_generative.py, keyed by the question
  (case/whitespace-normalized, so "What is Java?" and "what is java"
  hit the same entry).
- The next time ANY user asks the same question, the stored answer
  is returned instantly — no network call at all — and the chat
  shows a small "⚡ Instant (seen this before)" badge on it.
- This also makes previously-asked questions keep working even if
  Pollinations is briefly down, since nothing needs to be reached
  again for a cached answer.
- /health also reports how many answers are currently cached
  ("cached_answers").
- To clear it, just delete ai_cache.json — it's recreated
  automatically on the next new answer.

- This means the browser tab couldn't even connect to
  http://localhost:5001 — almost always because ai_generative.py
  isn't running. Start it (or run start.py) and try again.
- To check the server is BOTH running AND able to reach the AI
  model, visit http://localhost:5001/health in a browser. It
  returns {"model_reachable": true, ...} if everything's working, or
  {"model_reachable": false} if the server is up but the model itself
  is unreachable/rate-limited — wait a moment and retry.

Answer cache ("training" the AI with past answers):
- Every real answer (text, website-read, or image) is saved to
  ai_cache.json next to ai_generative.py, keyed by the question
  (case/whitespace-normalized, so "What is Java?" and "what is java"
  hit the same entry).
- The next time ANY user asks the same question, the stored answer
  is returned instantly — no network call at all — and the chat
  shows a small "⚡ Instant (seen this before)" badge on it.
- This also makes previously-asked questions keep working even if
  Pollinations is briefly down, since nothing needs to be reached
  again for a cached answer.
- /health also reports how many answers are currently cached
  ("cached_answers").
- To clear it, just delete ai_cache.json — it's recreated
  automatically on the next new answer.
