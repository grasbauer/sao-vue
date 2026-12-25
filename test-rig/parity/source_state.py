#!/usr/bin/env python3
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path


# Keep this digest format in sync with source-state.mjs.
def source_state(repo_root):
    revision = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=repo_root, text=True
    ).strip()
    listing = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        cwd=repo_root,
        text=True,
    )
    digest = hashlib.sha256()
    for relative in sorted((name for name in listing.split("\0") if name), key=lambda name: name.encode()):
        # The catalog is regenerated from completed evidence and verified as matrix input.
        if relative == "test-rig/parity/scenarios.tsv":
            continue
        filename = os.path.join(repo_root, relative)
        try:
            stat = os.lstat(filename)
            if os.path.islink(filename):
                data = os.readlink(filename).encode()
            else:
                data = Path(filename).read_bytes()
            mode = str(stat.st_mode & 0o111)
        except FileNotFoundError:
            data = b""
            mode = "missing"
        digest.update(relative.encode())
        digest.update(b"\0")
        digest.update(data)
        digest.update(b"\0")
        digest.update(mode.encode())
        digest.update(b"\0")
    return {"revision": revision, "treeSha256": digest.hexdigest()}


def repo_root():
    return Path(__file__).resolve().parents[2]


if __name__ == "__main__":
    print(json.dumps(source_state(repo_root()), separators=(",", ":")))
