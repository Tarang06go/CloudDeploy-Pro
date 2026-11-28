#!/usr/bin/env bash
# Build from the repository root on Linux. Only the resulting ZIP is retained.
set -euo pipefail
archive=$(realpath -m "${1:?supply a new ZIP output path}")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
docker buildx build --platform linux/amd64 --target job-zip-files --output "type=local,dest=$work" .
python3 - "$work" "$archive" <<'PY'
import os
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root, archive = map(Path, sys.argv[1:])
with ZipFile(archive, "x", ZIP_DEFLATED) as out:
    for directory, dirs, files in os.walk(root, followlinks=True):
        dirs[:] = sorted(d for d in dirs if d != ".bin")
        for name in sorted(files):
            path = Path(directory, name)
            if not path.resolve().is_relative_to(root.resolve()):
                raise ValueError(f"Dependency outside deployment package: {path}")
            out.write(path, path.relative_to(root))
    size = sum(entry.file_size for entry in out.infolist())
    if size > 250 * 1024**2:
        raise ValueError("Exceeds the Lambda uncompressed package quota")
print(f"{archive.stat().st_size} bytes compressed, {size} bytes extracted")
PY
