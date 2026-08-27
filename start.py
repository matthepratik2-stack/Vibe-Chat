"""
start.py
────────────────────────────────────────────────────────────────────
Launches everything VibeChat's AI panel needs with ONE command:

  1. Starts ai_generative.py (the Flask AI backend) on
     http://localhost:5001
  2. Serves this folder over HTTP on http://localhost:8000
  3. Opens the chat page in your default browser

Run:
    python start.py

Stop:
    Ctrl+C in this terminal (stops both servers)

IMPORTANT — "Can't reach the AI server" almost always means one of:
  • This script (or ai_generative.py) isn't actually running — check
    this terminal window is still open and shows no errors.
  • You're opening the chat page on a DIFFERENT device than the one
    running this script (e.g. viewing it on your phone while the
    server runs on your PC). "localhost" always means "this same
    device" — it can never reach another device on the network. If
    you need to test from a phone, replace "localhost" with your
    PC's LAN IP (e.g. http://192.168.1.23:8000/index-1.html) in the
    URL, and use that same IP in AI_CHAT_URL inside index-1.html.
────────────────────────────────────────────────────────────────────
"""

import http.server
import os
import socketserver
import subprocess
import sys
import threading
import time
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
FRONTEND_PORT = 8000
BACKEND_PORT = 5001


def check_backend_deps():
    """Fail with a clear one-line fix instead of a traceback if the
    backend's dependencies aren't installed yet."""
    missing = []
    for mod in ("flask", "flask_cors", "requests", "bs4"):
        try:
            __import__(mod)
        except ImportError:
            missing.append(mod)
    if missing:
        print("❌ Missing Python packages:", ", ".join(missing))
        print("   Fix: pip install flask flask-cors requests beautifulsoup4")
        sys.exit(1)


def pick_index_file():
    for name in ("index-1.html", "index.html"):
        if os.path.exists(os.path.join(HERE, name)):
            return name
    return "index.html"


def start_backend():
    print(f"🧠 Starting AI backend on http://localhost:{BACKEND_PORT} ...")
    return subprocess.Popen([sys.executable, os.path.join(HERE, "ai_generative.py")])


def main():
    os.chdir(HERE)
    check_backend_deps()

    backend = start_backend()
    time.sleep(1.5)  # give Flask a moment to bind the port before we open anything

    handler = http.server.SimpleHTTPRequestHandler
    httpd = socketserver.TCPServer(("0.0.0.0", FRONTEND_PORT), handler)

    index_file = pick_index_file()
    url = f"http://localhost:{FRONTEND_PORT}/{index_file}"
    print(f"💬 Chat app:   {url}")
    print("Press Ctrl+C here to stop both servers.\n")

    threading.Thread(target=lambda: (time.sleep(1), webbrowser.open(url)), daemon=True).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n🛑 Stopping...")
    finally:
        httpd.server_close()
        backend.terminate()
        try:
            backend.wait(timeout=5)
        except Exception:
            backend.kill()


if __name__ == "__main__":
    main()
