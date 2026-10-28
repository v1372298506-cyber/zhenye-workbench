#!/usr/bin/env python3
"""Prepare once, then send a web-only release over one SSH connection.

prepare is local; deploy defaults to a printed plan until --execute is given.
No credentials or business records are placed in the bundle.
"""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time

class ReleaseError(Exception):
    pass

def sha(data):
    return hashlib.sha256(data).hexdigest()

def emit(stage, **fields):
    print(json.dumps({'stage': stage, **fields}, ensure_ascii=False), flush=True)

def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root), *args])

def source_paths(root):
    names = git(root, 'ls-files', '-z', 'apps/web', 'package.json', 'package-lock.json').decode().split('\0')
    names = [name for name in names if name]
    for name in names:
        parts = Path(name).parts
        if any(part in {'node_modules', 'dist', 'secrets', '.git'} for part in parts) or Path(name).name.startswith('.env') or Path(name).suffix in {'.pem', '.key'}:
            raise ReleaseError('构建输入中有不允许打包的文件')
        if (root / name).is_symlink():
            raise ReleaseError('构建输入不能是符号链接')
    return sorted(names)

def fingerprint(root, paths):
    entries = {name: sha((root / name).read_bytes()) for name in paths}
    # Hash private local build inputs; their values and files never enter output.
    for folder in [root, root / 'apps/web']:
        for path in sorted(folder.glob('.env*')):
            if path.is_file():
                entries[str(path.relative_to(root))] = sha(path.read_bytes())
    entries['vite_environment'] = sha(json.dumps({key: value for key, value in os.environ.items() if key.startswith('VITE_')}, sort_keys=True).encode())
    entries['node_version'] = subprocess.check_output(['node', '--version']).decode().strip()
    return sha(json.dumps(entries, sort_keys=True).encode())

def artifact_manifest(folder):
    result = {}
    for path in sorted(folder.rglob('*')):
        if path.is_symlink():
            raise ReleaseError('构建产物不能是符号链接')
        if path.is_file():
            name = path.relative_to(folder).as_posix()
            if path.name.startswith('.env') or path.suffix in {'.pem', '.key'}:
                raise ReleaseError('构建产物含不允许发布的文件')
            result[name] = sha(path.read_bytes())
    if 'index.html' not in result:
        raise ReleaseError('没有找到完整的网页构建产物')
    return result

def cache_valid(folder, input_hash):
    try:
        state = json.loads((folder / 'build.json').read_text())
        return state['fingerprint'] == input_hash and state['artifacts'] == artifact_manifest(folder / 'html')
    except (OSError, ValueError, KeyError, ReleaseError):
        return False

def prepare(root, version, output, cache_root):
    started = time.monotonic()
    dirty = git(root, 'status', '--porcelain', '--untracked-files=all', '--', 'apps/web', 'package.json', 'package-lock.json')
    if dirty.strip():
        raise ReleaseError('请先保存并提交本次前端变动，避免发布旧包或混入其它变动')
    paths = source_paths(root)
    revision = git(root, 'rev-parse', 'HEAD').decode().strip()
    input_hash = fingerprint(root, paths)
    cache = cache_root / input_hash
    reused = cache_valid(cache, input_hash)
    build_started = time.monotonic()
    if not reused:
        cache.mkdir(parents=True, exist_ok=True)
        # Keep package output out of terminal/logs because local tools may print env.
        run = subprocess.run(['npm', 'run', 'build', '--workspace=@zhenyan/web'], cwd=root, capture_output=True)
        if run.returncode:
            raise ReleaseError('前端构建失败，未生成发布包；请单独检查本地构建')
        dist = root / 'apps/web/dist'
        assets = dist / 'assets'
        if any(b'installDesktopPreview' in p.read_bytes() or b'demo-crm-' in p.read_bytes() for p in assets.glob('*.js')):
            raise ReleaseError('生产构建中出现本地演示入口')
        artifacts = artifact_manifest(dist)
        if fingerprint(root, paths) != input_hash or git(root, 'status', '--porcelain', '--untracked-files=all', '--', 'apps/web', 'package.json', 'package-lock.json').strip():
            raise ReleaseError('构建期间前端输入发生变化，请重新准备')
        if (cache / 'html').exists():
            shutil.rmtree(cache / 'html')
        shutil.copytree(dist, cache / 'html')
        (cache / 'build.json').write_text(json.dumps({'fingerprint': input_hash, 'artifacts': artifacts}))
    build_seconds = round(time.monotonic()-build_started, 2)
    package_started = time.monotonic()
    artifacts = artifact_manifest(cache / 'html')
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise ReleaseError('发布包已存在，请选择新的输出路径')
    source = git(root, 'archive', '--format=tar.gz', 'HEAD', 'apps/web')
    manifest = {'schema': 1, 'version': version, 'revision': revision, 'fingerprint': input_hash,
                'artifacts': artifacts, 'sourceSha256': sha(source),
                'sources': {name: sha((root / name).read_bytes()) for name in paths if name.startswith('apps/web/')}}
    with tarfile.open(output, 'w:gz') as archive:
        for name, data in [('manifest.json', json.dumps(manifest).encode()), ('source.tar.gz', source)]:
            info = tarfile.TarInfo(name); info.size = len(data); info.mode = 0o600
            archive.addfile(info, io.BytesIO(data))
        for name in artifacts:
            archive.add(cache / 'html' / name, arcname='html/' + name, recursive=False)
    os.chmod(output, 0o600)
    emit('prepared', version=version, revision=revision[:7], bundle=str(output), bytes=output.stat().st_size,
         reusedBuild=reused, buildSeconds=build_seconds, packageSeconds=round(time.monotonic()-package_started, 2), totalSeconds=round(time.monotonic()-started, 2))
    return manifest

def inspect_bundle(bundle):
    with tarfile.open(bundle) as archive:
        try:
            manifest = json.load(archive.extractfile('manifest.json'))
        except (KeyError, TypeError, ValueError):
            raise ReleaseError('无效发布包')
    if manifest.get('schema') != 1 or not re.fullmatch(r'[0-9a-f]{40}', manifest.get('revision', '')):
        raise ReleaseError('无效版本信息')
    if not isinstance(manifest.get('version'), int) or manifest['version'] <= 0:
        raise ReleaseError('无效版本号')
    return manifest

def deploy(bundle, host, identity, root, execute=False):
    manifest = inspect_bundle(bundle)
    if host.startswith('-') or not re.fullmatch(r'[A-Za-z0-9_.@:-]+', host):
        raise ReleaseError('无效服务器地址')
    if not root.startswith('/opt/') or '..' in Path(root).parts:
        raise ReleaseError('服务器工作台目录必须位于 /opt 下')
    emit('deploy_plan', version=manifest['version'], revision=manifest['revision'][:7], execute=execute,
         service='web', connections=1, databaseBackup=False, fullSiteBackup=False,
         rollback='previous-web-image-and-existing-release-source')
    if not execute:
        return
    runner = Path(__file__).with_name('release_web_remote.py').read_bytes()
    bootstrap = 'import base64;exec(compile(base64.b64decode(' + repr(base64.b64encode(runner).decode()) + '),"web_release","exec"))'
    command = shlex.join(['sudo', '-n', 'python3', '-c', bootstrap, '--root', root,
                          '--sha256', sha(bundle.read_bytes())])
    args = ['ssh', '-i', str(identity), '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes',
            '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', host, command]
    started = time.monotonic()
    with bundle.open('rb') as stream:
        result = subprocess.run(args, stdin=stream)
    emit('deploy_finished', success=result.returncode == 0, totalSeconds=round(time.monotonic()-started, 2))
    if result.returncode:
        raise ReleaseError('网页发布未完成，请按阶段结果核对；不要直接重复覆盖')

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='mode', required=True)
    p = sub.add_parser('prepare'); p.add_argument('--version', type=int, required=True)
    p.add_argument('--output', type=Path, required=True)
    p.add_argument('--cache', type=Path, default=Path(tempfile.gettempdir())/'workbench-web-build-cache')
    d = sub.add_parser('deploy'); d.add_argument('bundle', type=Path)
    d.add_argument('--host', required=True); d.add_argument('--identity', type=Path, required=True)
    d.add_argument('--root', default='/opt/zhenyan-workbench'); d.add_argument('--execute', action='store_true')
    args = parser.parse_args()
    try:
        if args.mode == 'prepare':
            if args.version <= 0:
                raise ReleaseError('版本号必须为正整数')
            root = Path(subprocess.check_output(['git', 'rev-parse', '--show-toplevel'], text=True).strip())
            prepare(root, args.version, args.output, args.cache)
        else:
            deploy(args.bundle, args.host, args.identity, args.root, args.execute)
    except (ReleaseError, OSError, subprocess.CalledProcessError, tarfile.TarError) as error:
        emit('error', message=str(error) if isinstance(error, ReleaseError) else type(error).__name__)
        return 1
    return 0

if __name__ == '__main__':
    sys.exit(main())
