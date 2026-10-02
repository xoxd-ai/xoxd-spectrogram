#!/usr/bin/env python3
"""Bazel credential-helper: runtime gh auth, else GH_TOKEN/GITHUB_TOKEN, only for the private org URLs."""
import json
import os
import subprocess
import sys
from urllib.parse import urlparse


def token():
    try:
        result = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True)
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip()
    except OSError:
        pass
    return os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")


request = json.load(sys.stdin)
uri = urlparse(request.get("uri", ""))
allowed = (
    (uri.hostname == "raw.githubusercontent.com" and uri.path.startswith("/xoxd-ai/"))
    or (uri.hostname == "api.github.com" and uri.path.startswith("/repos/xoxd-ai/"))
    or (uri.hostname == "codeload.github.com" and uri.path.startswith("/xoxd-ai/"))
)
headers = {}
if allowed:
    value = token()
    if value:
        headers = {"Authorization": ["Bearer " + value]}
json.dump({"headers": headers}, sys.stdout)
