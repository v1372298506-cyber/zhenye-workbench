#!/usr/bin/env python3
"""Web-only remote transaction; invoked by release_web.py, not manually installed."""
import argparse
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import time
import urllib.request

MAX_PACKAGE = 50 * 1024 * 1024
MAX_EXPANDED = 150 * 1024 * 1024

class ReleaseError(Exception):
    pass

def sha(data):
    return hashlib.sha256(data).hexdigest()

def checked_path(name):
    path = Path(name)
    if not name or path.is_absolute() or '..' in path.parts or '\\' in name:
        raise ReleaseError('unsafe-path')
    if any(part in {'node_modules', '.git', 'secrets'} for part in path.parts) or path.name.startswith('.env') or path.suffix in {'.pem', '.key'}:
        raise ReleaseError('private-file-in-package')
    return path

def unpack(data):
    files = {}; total = 0
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:*') as archive:
        for item in archive:
            checked_path(item.name)
            if item.isdir():
                continue
            if not item.isfile() or item.name in files:
                raise ReleaseError('unsupported-archive-member')
            total += item.size
            if total > MAX_EXPANDED:
                raise ReleaseError('expanded-package-too-large')
            files[item.name] = archive.extractfile(item).read()
    return files

def source_files(data):
    files = unpack(data)
    if not files or any(not name.startswith('apps/web/') or 'dist' in Path(name).parts for name in files):
        raise ReleaseError('source-outside-web')
    return files

def validate_package(data, expected):
    if len(data) > MAX_PACKAGE or sha(data) != expected:
        raise ReleaseError('package-integrity')
    files = unpack(data)
    manifest = json.loads(files['manifest.json'])
    if manifest.get('schema') != 1 or not re.fullmatch('[0-9a-f]{40}', manifest.get('revision', '')) or not re.fullmatch('[0-9a-f]{64}', manifest.get('fingerprint', '')):
        raise ReleaseError('invalid-manifest')
    if type(manifest.get('version')) is not int or manifest['version'] <= 0:
        raise ReleaseError('invalid-version')
    artifacts = manifest['artifacts']
    if 'index.html' not in artifacts or not artifacts:
        raise ReleaseError('missing-index')
    expected_names = {'manifest.json', 'source.tar.gz'} | {'html/' + name for name in artifacts}
    if set(files) != expected_names:
        raise ReleaseError('unexpected-package-files')
    for name, digest in artifacts.items():
        checked_path(name)
        if sha(files['html/' + name]) != digest:
            raise ReleaseError('artifact-integrity')
    if sha(files['source.tar.gz']) != manifest['sourceSha256']:
        raise ReleaseError('source-archive-integrity')
    sources = source_files(files['source.tar.gz'])
    if {name: sha(content) for name, content in sources.items()} != manifest['sources']:
        raise ReleaseError('source-integrity')
    return manifest, files, sources

def run(args):
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode:
        # Do not print raw compose/SSH output, env, or complete docker inspect.
        raise ReleaseError('command-failed:' + args[0])
    return result.stdout.strip()

def snapshot():
    ids = run(['docker', 'ps', '-q']).splitlines()
    rows = json.loads(run(['docker', 'inspect', *ids])) if ids else []
    found = {row['Name'].lstrip('/'): row for row in rows}
    web = found.get('zhenyan-workbench-web-1')
    if not web:
        raise ReleaseError('web-container-not-found')
    labels = web['Config'].get('Labels') or {}
    configs = labels.get('com.docker.compose.project.config_files', '').split(',')
    return {'image': web['Image'], 'configs': configs, 'version': labels.get('org.opencontainers.image.version'),
            'protected': {name: row['Id'] for name, row in found.items() if name != 'zhenyan-workbench-web-1'},
            'port8000': run(['ss', '-ltnp', 'sport = :8000'])}

def previous_source(root, configs):
    """Use the existing prior release snapshot; do not create another backup."""
    for config in reversed(configs):
        folder = Path(config).resolve().parent
        if (root / 'releases').resolve() not in folder.parents:
            continue
        for bundle in [folder, folder / 'bundle']:
            archive = bundle / 'source.tar.gz'
            if not archive.is_file():
                continue
            files = source_files(archive.read_bytes())
            metadata = bundle / 'manifest.json'
            old_manifest = json.loads(metadata.read_text())['sources'] if metadata.is_file() else json.loads((bundle / 'source-sha256.json').read_text())
            if {name: sha(data) for name, data in files.items()} != old_manifest:
                raise ReleaseError('previous-source-integrity')
            return files
    raise ReleaseError('previous-release-source-not-found')

def write_files(root, files):
    for name, data in files.items():
        destination = root / checked_path(name)
        if destination.is_symlink() or root.resolve() not in destination.resolve().parents:
            raise ReleaseError('symlink-destination')
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_name(destination.name + '.web-release-tmp')
        temporary.write_bytes(data)
        os.replace(temporary, destination)

def compose_args(configs, override):
    result = ['docker', 'compose']
    for name in [*configs, str(override)]:
        result.extend(['-f', name])
    return result + ['up', '-d', '--no-deps', '--no-build', 'web']

def wait_ready(index_digest, timeout=45):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            health = run(['docker', 'inspect', '--format', '{{.State.Health.Status}}', 'zhenyan-workbench-web-1'])
            with urllib.request.urlopen('http://127.0.0.1/', timeout=3) as response:
                current = sha(response.read())
            if health == 'healthy' and current == index_digest:
                return
        except Exception:
            pass
        time.sleep(1)
    raise ReleaseError('new-web-readiness-timeout')

def transition(root, release, manifest, files, sources, before, previous, execute=run, ready=wait_ready, get_state=snapshot):
    version = manifest['version']; revision = manifest['revision']
    suffix = release.name.replace('.', '-')
    new_image = 'workbench-web:' + suffix
    old_image = 'workbench-web-rollback:' + suffix
    base_image = 'workbench-web-base:' + suffix
    execute(['docker', 'tag', before['image'], old_image])
    execute(['docker', 'tag', before['image'], base_image])
    for name, data in files.items():
        if name.startswith('html/'):
            write_files(release, {name: data})
    nginx = sources['apps/web/nginx.conf']
    (release / 'nginx.conf').write_bytes(nginx)
    (release / 'Dockerfile').write_text('FROM ' + base_image + '\nLABEL org.opencontainers.image.revision="' + revision + '" org.opencontainers.image.version="' + str(version) + '" workbench.web.fingerprint="' + manifest['fingerprint'] + '"\nCOPY html/ /usr/share/nginx/html/\nCOPY nginx.conf /etc/nginx/conf.d/default.conf\nHEALTHCHECK --interval=5s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1\n')
    timings = {}; stage = 'build-image'; started = time.monotonic()
    execute(['docker', 'build', '--pull=false', '-t', new_image, str(release)])
    execute(['docker', 'run', '--rm', '--network', 'none', '--entrypoint', 'nginx', new_image, '-t'])
    timings[stage] = round(time.monotonic()-started, 2)
    (release / 'activate.yml').write_text('services:\n  web:\n    image: ' + new_image + '\n')
    (release / 'rollback.yml').write_text('services:\n  web:\n    image: ' + old_image + '\n')
    switched = False; source_attempted = False
    try:
        stage = 'switch-and-ready'; started = time.monotonic(); switched = True
        # Set the rollback boundary BEFORE compose: compose can fail after replacing a container.
        execute(compose_args(before['configs'], release / 'activate.yml'))
        ready(manifest['artifacts']['index.html'])
        timings[stage] = round(time.monotonic()-started, 2)
        stage = 'verify-protection'; started = time.monotonic()
        after = get_state()
        if after['port8000'] != before['port8000'] or any(after['protected'].get(name) != ident for name, ident in before['protected'].items()):
            raise ReleaseError('protected-service-changed')
        stage = 'sync-web-source'; source_attempted = True
        write_files(root, sources)
        timings[stage] = round(time.monotonic()-started, 2)
    except BaseException as error:
        if switched:
            try:
                execute(compose_args(before['configs'], release / 'rollback.yml'))
                ready(before['indexSha256'])
                if source_attempted:
                    write_files(root, previous)
                    for name in set(sources)-set(previous):
                        if (root / name).exists():
                            (root / name).unlink()
            except BaseException:
                raise ReleaseError('rollback-failed-at:' + stage) from None
        raise ReleaseError('rolled-back-at:' + stage) from None
    return {'status': 'SUCCESS', 'version': version, 'revision': revision, 'timingsSeconds': timings,
            'protectedServicesUnchanged': True, 'databaseBackup': False, 'fullSiteBackup': False}

def main():
    parser = argparse.ArgumentParser(); parser.add_argument('--root', type=Path, required=True); parser.add_argument('--sha256', required=True)
    args = parser.parse_args(); root = args.root.resolve()
    if root.parent == Path('/') or not str(root).startswith('/opt/'):
        raise ReleaseError('invalid-workbench-root')
    started = time.monotonic()
    data = sys.stdin.buffer.read(MAX_PACKAGE + 1)
    manifest, files, sources = validate_package(data, args.sha256)
    releases = root / 'releases'
    lock = (releases / '.web-release.lock').open('a')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise ReleaseError('another-web-release-running')
    before = snapshot()
    with urllib.request.urlopen('http://127.0.0.1/', timeout=3) as response:
        before['indexSha256'] = sha(response.read())
    for name in before['configs']:
        config = Path(name).resolve()
        if root not in config.parents or not config.is_file():
            raise ReleaseError('invalid-current-compose-config')
    previous = previous_source(root, before['configs'])
    for name, content in previous.items():
        if not (root/name).is_file() or (root/name).is_symlink() or sha((root/name).read_bytes()) != sha(content):
            raise ReleaseError('server-source-drift')
    for name in set(sources)-set(previous):
        if (root/name).exists():
            raise ReleaseError('unowned-server-source')
    if previous == sources and before['indexSha256'] == manifest['artifacts']['index.html']:
        print(json.dumps({'status': 'ALREADY_CURRENT', 'seconds': round(time.monotonic()-started, 2)}), flush=True)
        lock.close(); return 0
    if str(before.get('version') or '').isdigit() and manifest['version'] <= int(before['version']):
        raise ReleaseError('release-version-must-increase')
    release = releases / ('web-' + str(manifest['version']) + '-' + manifest['revision'][:7] + '-' + time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()))
    release.mkdir(mode=0o700)
    (release/'manifest.json').write_bytes(files['manifest.json'])
    (release/'source.tar.gz').write_bytes(files['source.tar.gz'])
    print(json.dumps({'stage': 'preflight', 'status': 'passed', 'seconds': round(time.monotonic()-started, 2)}), flush=True)
    try:
        result = transition(root, release, manifest, files, sources, before, previous)
        result['totalSeconds'] = round(time.monotonic()-started, 2)
        (release/'result.json').write_text(json.dumps(result))
        print(json.dumps(result), flush=True)
    except BaseException as error:
        result = {'status': 'FAILED', 'reason': str(error) if isinstance(error, ReleaseError) else type(error).__name__}
        (release/'result.json').write_text(json.dumps(result)); print(json.dumps(result), flush=True)
        return 1
    finally:
        lock.close()
    return 0

if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        print(json.dumps({'status': 'STOPPED', 'reason': str(error) if isinstance(error, ReleaseError) else type(error).__name__}), flush=True)
        sys.exit(1)
