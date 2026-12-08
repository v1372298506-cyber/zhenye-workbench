"""Server transaction for release_workbench.py; runtime writes are release-scoped."""
import fcntl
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

from release_web_remote import MAX_PACKAGE, ReleaseError, previous_source, run, sha, unpack, validate_package, write_files

ROOT = Path('/opt/zhenyan-workbench')
SERVICES = ('crm-gateway', 'api', 'web')
CONTAINER = 'zhenyan-workbench-'
HEX = '[0-9a-f]{40}'
DIGEST = '[0-9a-f]{64}'


def emit(**values):
    print(json.dumps(values, sort_keys=True), flush=True)


def validate(data, digest):
    if len(data) > MAX_PACKAGE or sha(data) != digest:
        raise ReleaseError('package-integrity')
    files = unpack(data)
    meta = json.loads(files.pop('manifest.json'))
    bases, sources = meta['bases'], meta['sources']
    if (type(meta['version']) is not int or meta['version'] <= 0 or not re.fullmatch(HEX,meta['revision'])
        or not bases or not set(bases) <= set(SERVICES)
        or any(not re.fullmatch(HEX,base) for base in bases.values())):
        raise ReleaseError('invalid-manifest')
    web, webfiles, websources = {}, {}, {}
    if 'web' in bases:
        bundle = files.pop('web.tar.gz')
        web, webfiles, websources = validate_package(bundle, sha(bundle))
        if web['version'] != meta['version'] or web['revision'] != meta['revision']:
            raise ReleaseError('web-version-mismatch')
    matched = set()
    for name, entry in sources.items():
        service = entry['service']
        allowed = (
            service == 'api' and re.fullmatch(r'apps/api/src/(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_.-]+\.ts',name)
            or service == 'crm-gateway' and re.fullmatch(r'services/crm-gateway/[a-zA-Z0-9_]+\.py',name)
        )
        if not allowed or service not in bases or Path(name).name.startswith('test_') or '.test.' in name:
            raise ReleaseError('unsupported-runtime-path')
        old = entry['old']
        if (old is not None and not re.fullmatch(DIGEST,old)) or sha(files['patch/'+name]) != entry['new']:
            raise ReleaseError('source-integrity')
        matched.add(service)
    if set(files) != {'patch/'+name for name in sources} or matched != set(bases)-{'web'}:
        raise ReleaseError('package-scope')
    return meta, files, (web, webfiles), websources


def state(service):
    template = ('{{json .Id}} {{json .Image}} {{json .Config.Image}} '
                '{{json (index .Config.Labels "org.opencontainers.image.version")}} '
                '{{json (index .Config.Labels "org.opencontainers.image.revision")}} '
                '{{json (index .Config.Labels "com.docker.compose.project.config_files")}} '
                '{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}}')
    decoder = json.JSONDecoder()
    remaining = run(['docker','inspect','--format',template,CONTAINER+service+'-1'])
    values = []
    while remaining:
        value, offset = decoder.raw_decode(remaining)
        values.append(value)
        remaining = remaining[offset:].lstrip()
    ident,image,tag,version,commit,configs,health = values
    return dict(id=ident,image=image,tag=tag,version=version,revision=commit,configs=(configs or '').split(','),health=health)


def protected(services):
    containers = run(['docker','ps','--no-trunc','--format','{{.Names}} {{.ID}}']).splitlines()
    excluded = {CONTAINER+service+'-1' for service in services}
    return ({name:ident for name,ident in (line.split() for line in containers) if name not in excluded},
            run(['ss','-ltnp','sport = :8000']))


def check_configs(configs):
    if not configs or any(not Path(name).is_absolute() or not Path(name).is_file()
                          or ROOT not in Path(name).resolve().parents for name in configs):
        raise ReleaseError('compose-config-outside-workbench')


def switch(service, configs, override):
    check_configs(configs)
    compose = ['docker','compose','--project-name','zhenyan-workbench']
    for config in [*configs,str(override)]:
        compose.extend(['-f',config])
    run(compose+['up','-d','--no-deps','--no-build',service])


def public_digest(path):
    with urllib.request.urlopen('http://127.0.0.1'+path,timeout=4) as response:
        return sha(response.read())


def wait_for(check, failure, seconds=60):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        try:
            if check():
                return
        except (OSError,ReleaseError):
            pass
        time.sleep(1)
    raise ReleaseError(failure)


def start_services(folder, services, configs, images, override, attempted):
    for service in services:
        attempted.append(service)
        switch(service, configs[service], folder/override)
        def ready():
            current = state(service)
            return current['image']==images[service] and current['health']=='healthy'
        wait_for(ready,'readiness-'+service)
        emit(stage='healthy',service=service)


def available(web_assets):
    def healthy():
        public_digest('/api/health')
        return all(public_digest(path)==value for path,value in web_assets.items())
    wait_for(healthy,'proxy-health-or-web-assets',seconds=25)


def source(name):
    path = ROOT/name
    if path.resolve()!=path or ROOT not in path.parents or (path.exists() and not path.is_file()):
        raise ReleaseError('source-path-drift')
    return path.read_bytes() if path.is_file() else None


def digest(content):
    return sha(content) if content is not None else None


def saved_sources(folder, values, direction):
    result = {}
    for name, entry in values.items():
        expected = entry[direction]
        content = (folder/direction/name).read_bytes() if expected is not None else None
        if digest(content)!=expected:
            raise ReleaseError('rollback-source-integrity')
        result[name]=content
    return result


def apply(values):
    for name,value in values.items():
        source(name)  # Reject symlink targets before replacing or removing files.
        if value is None:
            (ROOT/name).unlink(missing_ok=True)
        else:
            write_files(ROOT,{name:value})


def transition(folder, record, target, fallback):
    services=record['services']
    configs=record['configs']
    images=record['images']
    changes=record['sources']
    assets=record['assets']
    override={'old':'rollback/compose.yml','new':'activate.yml'}
    current=saved_sources(folder,changes,fallback)
    updated=saved_sources(folder,changes,target)
    if any(state(service)['image']!=images[fallback][service] for service in services):
        raise ReleaseError('active-image-drift')
    if any(source(name)!=value for name,value in current.items()):
        raise ReleaseError('source-drift')
    before=protected(services)
    attempted=[]
    writing=False
    try:
        start_services(folder,services,configs,images[target],override[target],attempted)
        available(assets[target])
        if protected(services)!=before:
            raise ReleaseError('protected-service-changed')
        writing=True
        apply(updated)
    except (Exception,KeyboardInterrupt) as error:
        failed=False
        if writing:
            try:
                apply(current)
            except Exception:
                failed=True
        for service in reversed(attempted):
            try:
                start_services(folder,[service],configs,images[fallback],override[fallback],[])
            except Exception:
                failed=True
        try:
            available(assets[fallback])
        except Exception:
            failed=True
        emit(stage='recovery',status='FAILED' if failed else 'RESTORED',release=folder.name)
        raise ReleaseError('recovery-incomplete' if failed else str(error) if isinstance(error,ReleaseError) else type(error).__name__) from None


def recipe(service, image, meta, folder, patches, webfiles, websources):
    base = (f'FROM {image}\nLABEL org.opencontainers.image.version="{meta["version"]}" '
            f'org.opencontainers.image.revision="{meta["revision"]}"\n')
    if service=='api':
        write_files(folder,{'patch/'+name:value for name,value in patches.items()})
        return base+('COPY patch/ /app/\nRUN rm -rf /app/apps/api/dist && npm run build --workspace=@zhenyan/api\n'
                     'CMD ["node","apps/api/dist/main.js"]\n')
    if service=='crm-gateway':
        names={Path(name).name:value for name,value in patches.items()}
        write_files(folder,names)
        paths=' '.join(sorted(names))
        return base+f'COPY {paths} /app/\nRUN python -m py_compile {paths}\n'
    write_files(folder,{name:value for name,value in webfiles.items() if name.startswith('html/')})
    (folder/'nginx.conf').write_bytes(websources['apps/web/nginx.conf'])
    return base+'COPY html/ /usr/share/nginx/html/\nCOPY nginx.conf /etc/nginx/conf.d/default.conf\n'


def save_web_rollback(folder, previous):
    with tarfile.open(folder/'source.tar.gz','w:gz') as archive:
        for name,data in sorted(previous.items()):
            item=tarfile.TarInfo(name)
            item.size,item.mode=len(data),0o600
            archive.addfile(item,io.BytesIO(data))
    (folder/'manifest.json').write_text(json.dumps({'sources':{name:sha(data) for name,data in previous.items()}}))


def result(folder, status, **fields):
    record={'status':status,'release':folder.name,'checkedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),**fields}
    write_files(folder,{'result.json':json.dumps(record,sort_keys=True).encode()})
    emit(stage='result',**record)


def deploy(data, checksum):
    meta, files, (web,webfiles), websources = validate(data,checksum)
    services=[name for name in SERVICES if name in meta['bases']]
    prior={name:state(name) for name in services}
    configs={name:prior[name]['configs'] for name in services}
    for name,current in prior.items():
        check_configs(configs[name])
        if (current['revision']!=meta['bases'][name] or not str(current['version']).isdigit()
            or int(current['version'])>=meta['version'] or current['health']!='healthy'):
            raise ReleaseError('baseline-drift-'+name)
    updates={name:files['patch/'+name] for name in meta['sources']}
    for name,entry in meta['sources'].items():
        if digest(source(name))!=entry['old']:
            raise ReleaseError('runtime-source-drift')
    assets={'old':{},'new':{}}
    if web:
        previous=previous_source(ROOT,configs['web'])
        for name in set(websources)|set(previous):
            if source(name)!=previous.get(name):
                raise ReleaseError('web-source-drift')
            if previous.get(name)!=websources.get(name):
                updates[name]=websources.get(name)
        old_index=public_digest('/')
        assets['old']={'/':old_index,'/data-center':old_index}
        assets['new']={path:web['artifacts']['index.html'] for path in ('/','/data-center')}
        assets['new'].update({'/'+name:value for name,value in web['artifacts'].items() if name.startswith('assets/')})

    name=f'workbench-{meta["version"]}-{meta["revision"][:7]}-'+time.strftime('%Y%m%dT%H%M%SZ',time.gmtime())
    folder=ROOT/'releases'/name
    folder.mkdir(mode=0o700)
    (folder/'rollback').mkdir()
    if web:
        save_web_rollback(folder/'rollback',previous)
    # Keep the web source snapshot usable by the existing web-only release tool.
    for filename in ('source.tar.gz','manifest.json'):
        if web:
            (folder/filename).write_bytes(webfiles[filename])
    originals={name:source(name) for name in updates}
    for direction, values in [('old',originals),('new',updates)]:
        write_files(folder,{direction+'/'+name:value for name,value in values.items() if value is not None})
    receipt={**meta,'services':services,'configs':configs,'assets':assets,'images':{'old':{},'new':{}},
             'sources':{n:{'old':digest(originals[n]),'new':digest(values)} for n,values in updates.items()}}
    tags={'old':{},'new':{}}
    emit(stage='preflight',version=meta['version'],services=services,release=folder.name)
    for name in services:
        build=folder/name
        build.mkdir()
        tags['old'][name]=f'workbench-rollback:{folder.name}-{name}'
        tags['new'][name]=f'workbench-release-{meta["version"]}:{folder.name}-{name}'
        run(['docker','tag',prior[name]['image'],tags['old'][name]])
        receipt['images']['old'][name]=prior[name]['image']
        ownership={p:files['patch/'+p] for p,entry in meta['sources'].items() if entry['service']==name}
        (build/'Dockerfile').write_text(recipe(name,tags['old'][name],meta,build,ownership,webfiles,websources))
        with (folder/(name+'-build.log')).open('wb') as log:
            code=subprocess.run(['docker','build','--pull=false','--network=none','-t',tags['new'][name],str(build)],
                                stdout=log,stderr=subprocess.STDOUT,timeout=180).returncode
        if code:
            raise ReleaseError('image-build-'+name)
        if name=='web':
            run(['docker','run','--rm','--network','none','--entrypoint','nginx',tags['new'][name],'-t'])
        receipt['images']['new'][name]=run(['docker','image','inspect','--format','{{.Id}}',tags['new'][name]])
    for direction, filename in [('old','rollback/compose.yml'),('new','activate.yml')]:
        lines=['services:']
        for name, tag in tags[direction].items():
            lines.extend([f'  {name}:',f'    image: {tag}'])
            if name=='api':
                lines.append('    command: ["node","apps/api/dist/main.js"]')
        (folder/filename).write_text('\n'.join(lines)+'\n')
    (folder/'deployment.json').write_text(json.dumps(receipt,sort_keys=True))
    try:
        transition(folder,receipt,'new','old')
    except ReleaseError as error:
        result(folder,'FAILED',reason=str(error))
        raise
    result(folder,'SUCCESS',version=meta['version'],revision=meta['revision'])


def rollback(name):
    if not re.fullmatch(r'workbench-\d+-[0-9a-f]{7}-\d{8}T\d{6}Z',name):
        raise ReleaseError('invalid-release-name')
    folder=ROOT/'releases'/name
    if folder.resolve()!=folder:
        raise ReleaseError('invalid-release-path')
    receipt=json.loads((folder/'deployment.json').read_text())
    if not receipt['services'] or not set(receipt['services'])<=set(SERVICES):
        raise ReleaseError('invalid-rollback-services')
    transition(folder,receipt,'old','new')
    result(folder,'ROLLED_BACK',version=receipt['version'],revision=receipt['revision'])


def main():
    action=sys.argv[1]
    try:
        os.chdir(ROOT)
        if action=='status':
            keys=('version','revision','health')
            emit(services={name:{key:row[key] for key in keys}
                           for name in SERVICES for row in [state(name)]})
            return 0
        with (ROOT/'releases'/'.web-release.lock').open('a') as lock:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            if action=='deploy':
                deploy(sys.stdin.buffer.read(MAX_PACKAGE+1),sys.argv[2])
            elif action=='rollback':
                rollback(sys.argv[3])
            else:
                raise ReleaseError('invalid-action')
    except (Exception,KeyboardInterrupt) as error:
        emit(status='FAILED',reason=str(error) if isinstance(error,ReleaseError) else type(error).__name__)
        return 1
    return 0


if __name__=='__main__':
    sys.exit(main())
