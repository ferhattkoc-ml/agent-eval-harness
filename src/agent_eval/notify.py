"""Tell a human when a scheduled run goes wrong. One JSON POST that Slack and Discord incoming webhooks both accept."""
from __future__ import annotations

import json
import os
import urllib.request


def send_webhook(env_name: str, text: str) -> str | None:
    """POST `text` to the URL held in the environment variable `env_name`. Returns an error message, or None when sent.

    The URL comes from an environment variable, not an argument, because webhook URLs are secrets and arguments
    land in shell history and process lists. A failed notification never changes the run's exit code.
    """
    url = os.environ.get(env_name, "")
    if not url.startswith(("https://", "http://")):
        return f"{env_name} is not set to a URL, so nothing was sent"
    body = json.dumps({"text": text, "content": text}).encode()  # Slack reads "text", Discord reads "content"
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15):  # noqa: S310 - user-supplied endpoint
            return None
    except Exception as e:  # noqa: BLE001 - any network problem is only reported
        return f"webhook failed: {type(e).__name__}"
