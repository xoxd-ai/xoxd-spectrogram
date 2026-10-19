#!/usr/bin/env python3
"""Create the deterministic, explicitly narrowed public xoxd_spectrogram archive.

Same normalization and audit as the xoxd_theme 0.1.1 public carrier (site.scaffold
scripts/export-public-frontend.py): an allowlisted file set read from one immutable
commit, sorted PAX members, uid/gid/mtime 0, modes 0644/0755, gzip mtime 0, and the
xoxd-ai/bazel-registry manifest.json + SHA256SUMS that scripts/verify-public-frontend.py
checks against releases/<tag>/plan.json.

    python3 scripts/export-public.py --ref <commit> --registry-commit <sha> --output <dir>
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
# Exactly what an external consumer's build of //:pkg, //:test and //:typecheck reads.
# Root-module-only files (.bazelrc, MODULE.bazel.lock, the credential helper), the
# changelog and the operator-facing patches/upstream notes stay out.
ROOT_FILES = [
    ".bazelversion",
    ".npmrc",
    ".pnpmfile.cjs",
    "BUILD.bazel",
    "LICENSE",
    "MODULE.bazel",
    "NOTICE",
    "README.md",
    "package.json",
    "patches/svelte-check@4.7.6.patch",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "scripts/bazel/build-dist.mjs",
    "scripts/bazel/run-svelte-check.mjs",
    "scripts/ruby-fixtures.rb",
    "svelte.config.js",
    "tsconfig.json",
    "vitest.config.ts",
]
DIRECTORIES = ["src", "test"]

FORBIDDEN_PARTS = {".git", ".github", ".agents", ".claude", ".gemini", ".codex", "node_modules", "docs", "config", "tofu", "plugins"}
FORBIDDEN_NAMES = {"AGENTS.md", "CLAUDE.md", "GEMINI.md", ".env", ".env.local", "credentials.json"}
SECRET_PATTERNS = [
    re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    re.compile(rb"\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b"),
    re.compile(rb"\bAKIA[A-Z0-9]{16}\b"),
    re.compile(rb"(?:Great-Falls-Tool-Bus/meta|meta spec/|docs/agent-notes/|tinyland-nix|registry-credential-helper)"),
]


def git(repo: Path, *args: str) -> bytes:
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True).stdout


def files_at(repo: Path, ref: str) -> dict[str, tuple[bytes, int]]:
    """Allowlisted blobs at ref, with their git modes."""
    tree = {}
    for line in git(repo, "ls-tree", "-r", "-z", ref).split(b"\0"):
        if not line:
            continue
        meta, path = line.split(b"\t", 1)
        mode, kind, _ = meta.split(b" ")
        tree[path.decode()] = (mode.decode(), kind.decode())
    wanted = [name for name in tree if name in ROOT_FILES or name.split("/", 1)[0] in DIRECTORIES]
    missing = sorted(set(ROOT_FILES) - set(tree))
    if missing:
        raise ValueError(f"Export source lacks {missing}")
    result = {}
    for name in sorted(wanted):
        mode, kind = tree[name]
        if kind != "blob" or mode not in ("100644", "100755"):
            raise ValueError(f"Export refuses non-regular entry {name} ({mode} {kind})")
        result[name] = (git(repo, "show", f"{ref}:{name}"), 0o755 if mode == "100755" else 0o644)
    return result


def audit(files: dict[str, tuple[bytes, int]]) -> None:
    for name, (data, _) in files.items():
        if set(Path(name).parts) & FORBIDDEN_PARTS or Path(name).name in FORBIDDEN_NAMES:
            raise ValueError(f"Excluded archive entry: {name}")
        if not name.endswith(".woff2"):
            for pattern in SECRET_PATTERNS:
                if pattern.search(data):
                    raise ValueError(f"Public-source audit rejected {name}: {pattern.pattern.decode()}")
    for required in ["LICENSE", "NOTICE", "MODULE.bazel", "BUILD.bazel"]:
        if required not in files:
            raise ValueError(f"Archive lacks {required}")


def archive(files: dict[str, tuple[bytes, int]], prefix: str) -> bytes:
    audit(files)
    stream = io.BytesIO()
    with gzip.GzipFile(fileobj=stream, mode="wb", filename="", mtime=0, compresslevel=9) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.PAX_FORMAT) as tar:
            for name, (data, mode) in sorted(files.items()):
                info = tarfile.TarInfo(f"{prefix}/{name}")
                info.size = len(data)
                info.mtime = 0
                info.uid = info.gid = 0
                info.uname = info.gname = ""
                info.mode = mode
                tar.addfile(info, io.BytesIO(data))
    return stream.getvalue()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--ref", required=True, help="Immutable 40-character source commit to export")
    parser.add_argument("--registry-commit", required=True, help="xoxd-ai/bazel-registry commit the release plan builds on")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parent.parent)
    args = parser.parse_args()
    for flag, value in [("--ref", args.ref), ("--registry-commit", args.registry_commit)]:
        if not re.fullmatch(r"[0-9a-f]{40}", value):
            parser.error(f"{flag} must be an immutable commit")
    files = files_at(args.repo, args.ref)
    version = json.loads(files["package.json"][0])["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        parser.error("Source version must be an immutable semantic version")
    assert re.search(rf'module\([^)]*version = "{re.escape(version)}"', files["MODULE.bazel"][0].decode(), re.S), "MODULE.bazel and package.json disagree"
    prefix = f"{MODULE}-{version}"
    data = archive(files, prefix)
    # Verify determinism and the exact staged content before writing bytes.
    assert data == archive(files, prefix), "Non-deterministic archive"
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        assert [member.name for member in tar.getmembers()] == [f"{prefix}/{name}" for name in sorted(files)]
        for member in tar.getmembers():
            assert member.isfile() and tar.extractfile(member).read() == files[member.name[len(prefix) + 1:]][0]
    asset = f"{prefix}.tar.gz"
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / asset).write_bytes(data)
    digest = hashlib.sha256(data).digest()
    record = {"module": MODULE, "version": version, "asset": asset, "strip_prefix": prefix, "sha256": digest.hex(), "integrity": "sha256-" + base64.b64encode(digest).decode(), "files": len(files)}
    manifest = {"tag": f"xoxd-spectrogram-public-v{version}", "repository": "xoxd-ai/bazel-registry", "registry_commit": args.registry_commit, "artifacts": [record]}
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (args.output / "SHA256SUMS").write_text(f"{record['sha256']}  {asset}\n")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
