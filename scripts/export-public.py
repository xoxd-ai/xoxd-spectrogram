#!/usr/bin/env python3
"""Create the deterministic, narrowed public xoxd_spectrogram release archive.

Mirrors site.scaffold's scripts/export-public-frontend.py (the xoxd_theme 0.1.1
exporter): the same normalized PAX/gzip bytes, exclusion rules and content audit.
Files come from the committed tree at --ref, never the working tree, so a local
node_modules/ or bazel-* symlink cannot reach the archive. The registry's
`Public frontend release` workflow runs this at the plan's pinned commit and
verifies the output against releases/<tag>/plan.json.
"""
from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

MODULE = "xoxd_spectrogram"
FORBIDDEN_PARTS = {".git", ".github", ".agents", ".claude", ".gemini", ".codex", "node_modules", "docs", "config", "tofu", "plugins"}
FORBIDDEN_NAMES = {"AGENTS.md", "CLAUDE.md", "GEMINI.md", ".env", ".env.local", "credentials.json"}
# Root-only or private-access files a consumer of the external module never reads:
# .bazelrc (registry pin and credential helpers), the root lockfile, the GitHub
# credential helper itself, and this exporter (its audit patterns would trip itself).
EXCLUDED = {".bazelrc", "MODULE.bazel.lock", "scripts/bazel/github-credential-helper.py", "scripts/export-public.py"}
SECRET_PATTERNS = [
    re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    re.compile(rb"\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b"),
    re.compile(rb"\bAKIA[A-Z0-9]{16}\b"),
    re.compile(rb"(?:Great-Falls-Tool-Bus/meta|meta spec/|docs/agent-notes/|tinyland-nix|registry-credential-helper)"),
]
REQUIRED = ["LICENSE", "NOTICE", "MODULE.bazel", "BUILD.bazel", "package.json", "pnpm-lock.yaml"]


def git(source: Path, *args: str) -> bytes:
    return subprocess.run(["git", "-C", str(source), *args], check=True, capture_output=True).stdout


EXECUTABLE: set[str] = set()


def committed_files(source: Path, ref: str) -> dict[str, bytes]:
    result = {}
    for record in git(source, "ls-tree", "-r", "-z", "--full-tree", ref).split(b"\0"):
        if not record:
            continue
        meta, name = record.split(b"\t", 1)
        mode, kind, obj = meta.split(b" ")
        path = name.decode()
        if path in EXCLUDED:
            continue
        if kind != b"blob" or mode not in (b"100644", b"100755"):
            raise ValueError(f"Export refuses non-regular entry: {path} ({mode.decode()} {kind.decode()})")
        if set(Path(path).parts) & FORBIDDEN_PARTS or Path(path).name in FORBIDDEN_NAMES:
            raise ValueError(f"Export refuses excluded source: {path}")
        if mode == b"100755":
            EXECUTABLE.add(path)
        result[path] = git(source, "cat-file", "blob", obj.decode())
    return result


def audit(files: dict[str, bytes]) -> None:
    for name, data in files.items():
        if any(part in FORBIDDEN_PARTS for part in Path(name).parts) or Path(name).name in FORBIDDEN_NAMES:
            raise ValueError(f"Excluded archive entry: {name}")
        if not name.endswith(".woff2"):
            for pattern in SECRET_PATTERNS:
                if pattern.search(data):
                    raise ValueError(f"Public-source audit rejected {name}: {pattern.pattern.decode()}")
    for required in REQUIRED:
        if required not in files:
            raise ValueError(f"Archive lacks {required}")


def archive(files: dict[str, bytes], prefix: str) -> bytes:
    audit(files)
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode="wb", filename="", mtime=0, compresslevel=9) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.PAX_FORMAT) as tar:
            for name, data in sorted(files.items()):
                info = tarfile.TarInfo(f"{prefix}/{name}")
                info.size = len(data)
                info.mtime = 0
                info.uid = info.gid = 0
                info.uname = info.gname = ""
                info.mode = 0o755 if name in EXECUTABLE else 0o644
                tar.addfile(info, io.BytesIO(data))
    return stream.getvalue()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--ref", default="HEAD", help="Committed tree to export: HEAD (local default) or a full 40-hex commit SHA")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--registry-commit", required=True)
    parser.add_argument("--tag", required=True, help="Release tag the manifest records")
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.registry_commit):
        parser.error("--registry-commit must be an immutable commit")
    if not re.fullmatch(r"[A-Za-z0-9._-]+-v[0-9]+\.[0-9]+\.[0-9]+", args.tag):
        parser.error("--tag must be a versioned release tag")
    # A branch or tag name can move between the plan and the export; only HEAD
    # (a local working export) or an immutable commit SHA is accepted.
    if args.ref != "HEAD" and not re.fullmatch(r"[0-9a-f]{40}", args.ref):
        parser.error("--ref must be HEAD or a full 40-hex commit SHA")
    files = committed_files(args.source, args.ref)
    version = json.loads(files["package.json"])["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        parser.error("Source version must be an immutable semantic version")
    # Explicit checks, not assert: `python -O` would strip an assert.
    if not re.search(rf'module\([^)]*version = "{re.escape(version)}"', files["MODULE.bazel"].decode(), re.S):
        parser.error("MODULE.bazel and package.json versions differ")
    if not args.tag.endswith(f"-v{version}"):
        parser.error(f"--tag must end with -v{version}")
    prefix = f"{MODULE}-{version}"
    data = archive(files, prefix)
    # Verify determinism and the exact staged content before writing bytes.
    if data != archive(files, prefix):
        raise SystemExit(f"Non-deterministic archive: {MODULE}")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        members = tar.getmembers()
        if [member.name for member in members] != [f"{prefix}/{name}" for name in sorted(files)]:
            raise SystemExit("Staged archive member list differs from the committed tree")
        for member in members:
            if not member.isfile() or tar.extractfile(member).read() != files[member.name[len(prefix) + 1:]]:
                raise SystemExit(f"Staged archive entry differs from the committed tree: {member.name}")
    args.output.mkdir(parents=True, exist_ok=True)
    asset = f"{prefix}.tar.gz"
    (args.output / asset).write_bytes(data)
    digest = hashlib.sha256(data).digest()
    record = {"module": MODULE, "version": version, "asset": asset, "strip_prefix": prefix, "sha256": digest.hex(), "integrity": "sha256-" + base64.b64encode(digest).decode(), "files": len(files)}
    manifest = {"tag": args.tag, "repository": "xoxd-ai/bazel-registry", "registry_commit": args.registry_commit, "artifacts": [record]}
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (args.output / "SHA256SUMS").write_text(f"{record['sha256']}  {asset}\n")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
