#!/usr/bin/env python3
"""Prepare, inspect, deploy or roll back a workbench code-only release."""
import argparse
import base64
import io
import json
import re
import shlex
import subprocess
import sys
import tarfile
from pathlib import Path

from release_web import prepare as prepare_web
from release_web_remote import ReleaseError, sha, unpack
from release_workbench_remote import SERVICES, validate

ROOT = Path(__file__).resolve().parent.parent
API = 'apps/api/'
GATEWAY = 'services/crm-gateway/'


def git(*args):
    return subprocess.check_output(['git', '-C', str(ROOT), *args])


def revision(name):
    if name != 'HEAD' and not re.fullmatch('[0-9a-f]{7,40}', name):
        raise ReleaseError('commit SHA required')
    return git('rev-parse', '--verify', name + '^{commit}').decode().strip()


def changed(base, head, *paths):
    values = git('diff', '--name-only', '-z', base, head, '--', *paths).decode().split('\0')
    return [name for name in values if name]


def read(commit, name):
    if git('ls-tree', '--name-only', commit, '--', name).strip():
        return git('show', commit + ':' + name)
    return None


def runtime_changes(service, base, head):
    shared = ['package.json', 'package-lock.json']
    protected = shared + [API + name for name in ('Dockerfile', 'prisma', 'package.json', 'tsconfig.json')]
    if service == 'crm-gateway':
        protected = [GATEWAY + name for name in ('Dockerfile', 'requirements.txt')]
    if changed(base, head, *protected):
        raise ReleaseError(f'{service}: build inputs changed; use a dependency/schema release')
    prefix = API + 'src/' if service == 'api' else GATEWAY
    result = {}
    for name in changed(base, head, prefix):
        leaf = Path(name).name
        if service == 'api' and ('.test.' in leaf or '/test-support/' in name):
            continue
        if service == 'crm-gateway' and (leaf.startswith('test_') or leaf in {'README.md', 'AGENTS.md'}):
            continue
        old, new = read(base, name), read(head, name)
        if new is None:
            raise ReleaseError(f'{service}: runtime deletion needs its own image build')
        result[name] = (old, new)
    if not result:
        raise ReleaseError(f'{service}: no runtime changes')
    return result


def prepare(args):
    head = revision('HEAD')
    requested = {'crm-gateway':args.from_gateway, 'api':args.from_api, 'web':args.from_web}
    bases = {service:revision(requested[service]) for service in SERVICES if requested[service]}
    if not bases or args.version < 1 or args.output.exists():
        raise ReleaseError('provide service baselines, a positive version and a new output path')
    contents = {}
    manifest = {'version': args.version, 'revision': head, 'bases': bases, 'sources': {}}
    for service, base in bases.items():
        if subprocess.run(['git','-C',str(ROOT),'merge-base','--is-ancestor',base,head]).returncode:
            raise ReleaseError(f'{service}: baseline is outside HEAD history')
        if service == 'web':
            from tempfile import TemporaryDirectory
            with TemporaryDirectory(prefix='workbench-web-package-') as folder:
                web = Path(folder) / 'web.tar.gz'
                prepare_web(ROOT, args.version, web, args.web_cache)
                contents['web.tar.gz'] = web.read_bytes()
            continue
        for name,(old,new) in runtime_changes(service,base,head).items():
            manifest['sources'][name]={'service':service,'old':sha(old) if old is not None else None,'new':sha(new)}
            contents['patch/'+name]=new
    contents['manifest.json'] = json.dumps(manifest, sort_keys=True).encode()
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer,mode='w:gz') as tar:
        for name,data in sorted(contents.items()):
            item=tarfile.TarInfo(name)
            item.size,item.mode=len(data),0o600
            tar.addfile(item, io.BytesIO(data))
    packed=buffer.getvalue()
    validate(packed,sha(packed))
    with args.output.open('xb') as output:
        output.write(packed)
    args.output.chmod(0o600)
    print(json.dumps({'status':'PREPARED','version':args.version,'revision':head,
                      'services':list(bases),'bundle':str(args.output)}))


def remote(args):
    data = args.bundle.read_bytes() if args.action=='deploy' else b''
    plan={'action':args.action,'execute':args.execute}
    if args.action=='deploy':
        meta, _, _, _ = validate(data,sha(data))
        plan.update(version=meta['version'], revision=meta['revision'], services=list(meta['bases']))
    if args.action=='rollback':
        plan['release']=args.release
    print(json.dumps(plan), flush=True)
    if not args.execute:
        return 0
    if not re.fullmatch('[A-Za-z0-9_.@:-]+', args.host) or args.host.startswith('-'):
        raise ReleaseError('invalid SSH host')
    folder=Path(__file__).parent
    shared=(folder/'release_web_remote.py').read_text().split("if __name__ == '__main__':",1)[0]
    runner=(folder/'release_workbench_remote.py').read_text().replace(
        'from release_web_remote import MAX_PACKAGE, ReleaseError, previous_source, run, sha, unpack, validate_package, write_files',
        '',1)
    code='import base64;exec(compile(base64.b64decode('+repr(base64.b64encode((shared+runner).encode()).decode())+'),"workbench_release","exec"))'
    command=shlex.join(['sudo','-n','python3','-c',code,args.action,sha(data),getattr(args,'release','')])
    ssh=['ssh','-i',str(args.identity),'-o','IdentitiesOnly=yes','-o','BatchMode=yes',
         '-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=8','-o','ServerAliveInterval=15',args.host,command]
    return subprocess.run(ssh,input=data).returncode


def main():
    from tempfile import gettempdir
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest='action',required=True)
    pack=commands.add_parser('prepare')
    pack.add_argument('--version',required=True,type=int)
    pack.add_argument('--from-api')
    pack.add_argument('--from-gateway')
    pack.add_argument('--from-web')
    pack.add_argument('--output',required=True,type=Path)
    pack.add_argument('--web-cache',type=Path,default=Path(gettempdir())/'workbench-web-build-cache')
    for action in ('status','deploy','rollback'):
        command=commands.add_parser(action)
        if action=='deploy': command.add_argument('bundle',type=Path)
        if action=='rollback': command.add_argument('release')
        command.add_argument('--host',required=True)
        command.add_argument('--identity',required=True,type=Path)
        command.add_argument('--execute',action='store_true')
    args=parser.parse_args()
    try:
        if args.action=='prepare':
            prepare(args)
            return 0
        return remote(args)
    except (ReleaseError, OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(json.dumps({'status':'FAILED','reason':str(error) if isinstance(error,ReleaseError) else type(error).__name__}))
        return 1


if __name__=='__main__':
    sys.exit(main())
