#!/usr/bin/env python3
"""Bazel credential-helper: a GitHub token, only for the private xoxd-ai org URLs.

Locally: runtime `gh auth token`, else GH_TOKEN/GITHUB_TOKEN. In CI (CI=true): GH_TOKEN, else
GITHUB_TOKEN, and `gh` is never consulted, so a runner-level gh login cannot lend a different
identity (TIN-5100; the release step sets GH_TOKEN from XORUBY_BAZEL_READ_TOKEN).
"""
import json
import os
import subprocess
import sys
from urllib.parse import urlparse


def env_token(environ):
    return environ.get("GH_TOKEN") or environ.get("GITHUB_TOKEN")


def token(environ=os.environ):
    if environ.get("CI", "").lower() == "true":
        return env_token(environ)
    try:
        result = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True)
        if result.returncode == 0 and result.stdout.strip():
            return result.stdout.strip()
    except OSError:
        pass
    return env_token(environ)


def allowed(uri):
    uri = urlparse(uri)
    return (
        (uri.hostname == "raw.githubusercontent.com" and uri.path.startswith("/xoxd-ai/"))
        or (uri.hostname == "api.github.com" and uri.path.startswith("/repos/xoxd-ai/"))
        or (uri.hostname == "codeload.github.com" and uri.path.startswith("/xoxd-ai/"))
    )


def main():
    request = json.load(sys.stdin)
    headers = {}
    if allowed(request.get("uri", "")):
        value = token()
        if value:
            headers = {"Authorization": ["Bearer " + value]}
    json.dump({"headers": headers}, sys.stdout)


if __name__ == "__main__":
    main()
