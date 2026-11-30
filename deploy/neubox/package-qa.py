#!/usr/bin/env python3
"""Package only the audited QA application; never collect config or token files."""
import argparse
import hashlib
import json
from pathlib import Path
import zipfile

parser = argparse.ArgumentParser()
parser.add_argument('output', type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parent
paths = sorted([*root.joinpath('src').glob('*.php'), root / 'public' / 'index.php', root / 'public' / '.htaccess'])
assert all(p.is_file() and not p.is_symlink() for p in paths)
args.output.parent.mkdir(parents=True, exist_ok=True)
manifest = {}
with zipfile.ZipFile(args.output, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for path in paths:
        relative = path.relative_to(root).as_posix()
        data = path.read_bytes()
        manifest[relative] = hashlib.sha256(data).hexdigest()
        item = zipfile.ZipInfo('triplogix-qa-api/' + relative, date_time=(2026, 11, 29, 0, 0, 0))
        item.compress_type = zipfile.ZIP_DEFLATED
        item.external_attr = (0o100644 if relative.startswith('public/') else 0o100600) << 16
        archive.writestr(item, data)
    item = zipfile.ZipInfo('triplogix-qa-api/QA_MANIFEST.json', date_time=(2026, 11, 29, 0, 0, 0))
    item.external_attr = 0o100600 << 16
    archive.writestr(item, json.dumps(manifest, sort_keys=True, indent=2) + '\n')
print(json.dumps({'package': str(args.output), 'files': len(paths), 'sha256': hashlib.sha256(args.output.read_bytes()).hexdigest()}))
