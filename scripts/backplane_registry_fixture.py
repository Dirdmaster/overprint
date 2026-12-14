"""Create a private Cargo registry stand-in from exact cached release archives.

This only writes beneath the explicit output directory. It never changes Cargo's
cache, publishes a crate, or configures the user's global Cargo settings.
"""
from pathlib import Path, PurePosixPath
import argparse
import hashlib
import json
import os
import shutil
import tarfile


def digest(data):
    return hashlib.sha256(data).hexdigest()


def unpack(archive, destination):
    destination.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive) as source:
        members = source.getmembers()
        if len(members) > 10000 or sum(member.size for member in members) > 128 * 1024 * 1024:
            raise ValueError('Crate exceeds fixture limits')
        roots = {PurePosixPath(member.name).parts[0] for member in members}
        if len(roots) != 1:
            raise ValueError('A Cargo archive must have one root')
        root = destination / roots.pop()
        if root.exists() or root.is_symlink():
            raise FileExistsError(root)
        checksums = {}
        for member in members:
            path = PurePosixPath(member.name)
            if path.is_absolute() or '..' in path.parts or '\\' in member.name or not (member.isfile() or member.isdir()):
                raise ValueError('Unsafe Cargo archive entry')
            target = destination.joinpath(*path.parts)
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                payload = source.extractfile(member).read()
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(payload)
                checksums[str(target.relative_to(root))] = digest(payload)
        (root / '.cargo-checksum.json').write_text(json.dumps({'files': checksums, 'package': digest(archive.read_bytes())}))
        return root


def prepare_cache(destination):
    destination.mkdir(parents=True, exist_ok=True)
    cargo_home = Path(os.environ.get('CARGO_HOME', Path.home() / '.cargo'))
    archives = sorted((cargo_home / 'registry/cache').glob('index.crates.io-*/*.crate'))
    if not archives:
        raise ValueError('No cached crates.io release archives; fetch the consumer dependencies first')
    for archive in archives:
        name = archive.name.removesuffix('.crate')
        if name.startswith('overprint-backplane-'):
            continue
        target = destination / name
        if target.exists():
            metadata = target / '.cargo-checksum.json'
            if metadata.is_file():
                continue
            raise ValueError(f'Incomplete cached fixture: {target}')
        unpack(archive, destination)


def prepare(archive, destination, cache):
    prepare_cache(cache)
    registry = destination / 'registry'
    registry.mkdir(parents=True, exist_ok=True)
    for source in cache.iterdir():
        target = registry / source.name
        if target.is_symlink() and target.resolve() != source.resolve():
            target.unlink()
        if not target.exists():
            target.symlink_to(source, target_is_directory=True)
    package_name = archive.name.removesuffix('.crate')
    previous = registry / package_name
    if previous.is_symlink():
        previous.unlink()
    elif previous.exists():
        shutil.rmtree(previous)
    package = unpack(archive, registry)
    config = destination / 'registry-config.toml'
    config.write_text('[source.crates-io]\nreplace-with="silk-prerelease-fixture"\n[source.silk-prerelease-fixture]\ndirectory=' + json.dumps(str(registry)) + '\n')
    return {'package': str(package), 'config': str(config), 'archiveSha256': digest(archive.read_bytes())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--cache', type=Path)
    args = parser.parse_args()
    output = args.output.resolve()
    cache = (args.cache or output / 'cached-registry').resolve()
    print(json.dumps(prepare(args.archive.resolve(), output, cache)))


if __name__ == '__main__':
    main()
