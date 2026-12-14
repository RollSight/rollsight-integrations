"""Verify one prepared Foundry ZIP before publication. Does not build or publish."""
from hashlib import sha256
import json
from pathlib import Path
import sys
from zipfile import ZipFile

root = Path(__file__).resolve().parent
module = root / 'rollsight-integration'
archive = root / 'rollsight-integration.zip'
digest = sha256(archive.read_bytes()).hexdigest()
if len(sys.argv) != 2 or sys.argv[1] != digest:
    sys.exit('Expected the SHA-256 of the tested ZIP.')
manifest = json.loads((module / 'module.json').read_text(encoding='utf-8'))
target = f"https://github.com/RollSight/rollsight-integrations/releases/download/v{manifest['version']}/{archive.name}"
if manifest['download'] != target or manifest['id'] != module.name:
    sys.exit('Manifest version, module ID or download does not match the candidate.')
files = {p.relative_to(root).as_posix(): p for p in module.rglob('*')
         if p.is_file() and p.name != '.DS_Store'}
with ZipFile(archive) as package:
    names = [item.filename for item in package.infolist() if not item.is_dir()]
    if sorted(names) != sorted(files):
        sys.exit('Missing, duplicate or unexpected ZIP members.')
    for name, path in files.items():
        if path.is_symlink() or package.read(name) != path.read_bytes():
            sys.exit(f'Archive/source mismatch at {name}')
print(f"Verified {manifest['id']} {manifest['version']}, {len(files)} files, SHA-256 {digest}")
