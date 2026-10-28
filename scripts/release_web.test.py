import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).parent

def load(name, filename):
    spec=importlib.util.spec_from_file_location(name, ROOT/filename);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module

local=load('local_web_release','release_web.py')
remote=load('remote_web_release','release_web_remote.py')

def archive(files, symlink=None):
    stream=io.BytesIO()
    with tarfile.open(fileobj=stream, mode='w:gz') as tar:
        for name,data in files.items():
            entry=tarfile.TarInfo(name);entry.size=len(data);tar.addfile(entry,io.BytesIO(data))
        if symlink:
            entry=tarfile.TarInfo(symlink);entry.type=tarfile.SYMTYPE;entry.linkname='/etc/passwd';tar.addfile(entry)
    return stream.getvalue()

def package():
    sources={'apps/web/src/main.tsx':b'current','apps/web/nginx.conf':b'server {}'}
    source=archive(sources);html=b'<html>new</html>'
    manifest={'schema':1,'version':999,'revision':'a'*40,'fingerprint':'b'*64,'sourceSha256':remote.sha(source),'sources':{name:remote.sha(data) for name,data in sources.items()},'artifacts':{'index.html':remote.sha(html)}}
    files={'manifest.json':json.dumps(manifest).encode(),'source.tar.gz':source,'html/index.html':html}
    return archive(files),manifest,files,sources

class BundleTests(unittest.TestCase):
    def test_complete_package_and_fingerprint(self):
        data,manifest,_,sources=package();actual,_,values=remote.validate_package(data,remote.sha(data));self.assertEqual(actual,manifest);self.assertEqual(values,sources)
    def test_wrong_upload_hash_stops_before_mutation(self):
        data,*_=package()
        with self.assertRaisesRegex(remote.ReleaseError,'package-integrity'):remote.validate_package(data,'0'*64)
    def test_archive_cannot_escape_or_link(self):
        for data in [archive({'../secret':b'x'}),archive({'/root/secret':b'x'}),archive({},symlink='file')]:
            with self.assertRaises(remote.ReleaseError):remote.unpack(data)
    def test_private_paths_and_nonweb_source_rejected(self):
        for name in ['apps/web/.env','secret.pem','node_modules/x','apps/web/src/../x']:
            with self.assertRaises(remote.ReleaseError):remote.checked_path(name)
        with self.assertRaisesRegex(remote.ReleaseError,'source-outside-web'):remote.source_files(archive({'apps/api/main.ts':b'x'}))
    def test_modified_artifact_or_source_is_rejected(self):
        _,manifest,files,_=package()
        files['html/index.html']=b'wrong';data=archive(files)
        with self.assertRaisesRegex(remote.ReleaseError,'artifact-integrity'):remote.validate_package(data,remote.sha(data))
        files['html/index.html']=b'<html>new</html>';files['source.tar.gz']=b'wrong';data=archive(files)
        with self.assertRaisesRegex(remote.ReleaseError,'source-archive-integrity'):remote.validate_package(data,remote.sha(data))
    def test_extra_files_rejected(self):
        _,_,files,_=package();files['credentials.txt']=b'bad';data=archive(files)
        with self.assertRaisesRegex(remote.ReleaseError,'unexpected-package-files'):remote.validate_package(data,remote.sha(data))
    def test_cache_must_match_sources_and_every_artifact(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);(root/'html').mkdir();(root/'html/index.html').write_text('a');state={'fingerprint':'abc','artifacts':local.artifact_manifest(root/'html')};(root/'build.json').write_text(json.dumps(state))
            self.assertTrue(local.cache_valid(root,'abc'));self.assertFalse(local.cache_valid(root,'changed'));(root/'html/index.html').write_text('tampered');self.assertFalse(local.cache_valid(root,'abc'))
    def test_dry_run_never_ssh_or_executes(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'release.tar.gz';path.write_bytes(package()[0])
            with patch.object(local.subprocess,'run') as call,contextlib.redirect_stdout(io.StringIO()) as output:local.deploy(path,'ecs-user@example.test',Path('/safe/key'),'/opt/workbench')
            call.assert_not_called();self.assertFalse(json.loads(output.getvalue())['execute'])
    def test_invalid_host_cannot_inject_ssh_options(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'release.tar.gz';path.write_bytes(package()[0])
            for host in ['-oProxyCommand=bad','host;cmd','user@host path']:
                with self.assertRaises(local.ReleaseError):local.deploy(path,host,Path('/safe/key'),'/opt/workbench')

class TransactionTests(unittest.TestCase):
    def run_release(self,failure=None):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);root=Path(temp.name);release=root/'release';release.mkdir()
        _,manifest,files,sources=package();old={'apps/web/src/main.tsx':b'old','apps/web/nginx.conf':b'old nginx'};remote.write_files(root,old)
        before={'image':'old-image-id','configs':['/opt/workbench/docker-compose.yml'],'protected':{'api':'api-id','db':'db-id'},'port8000':'listener','indexSha256':'old-html-digest'}
        commands=[];ready_calls=[]
        def execute(args):
            commands.append(args)
            if failure=='compose' and 'compose' in args and any(str(arg).endswith('activate.yml') for arg in args):raise remote.ReleaseError('partial-compose-failure')
            return ''
        def ready(digest):
            ready_calls.append(digest)
            if failure=='ready' and digest!='old-html-digest':raise remote.ReleaseError('readiness-failure')
        def state():
            return {**before,'protected':{'api':'changed-api','db':'db-id'}} if failure=='protected' else before
        return root,release,manifest,files,sources,old,before,commands,ready_calls,execute,ready,state
    def test_success_updates_only_web_with_no_dependencies(self):
        root,release,manifest,files,sources,old,before,commands,ready_calls,execute,ready,state=self.run_release()
        result=remote.transition(root,release,manifest,files,sources,before,old,execute,ready,state)
        self.assertEqual(result['status'],'SUCCESS');self.assertEqual((root/'apps/web/src/main.tsx').read_bytes(),b'current');self.assertFalse(result['databaseBackup']);self.assertFalse(result['fullSiteBackup'])
        switches=[cmd for cmd in commands if 'compose' in cmd];self.assertEqual(len(switches),1);self.assertEqual(switches[0][-5:],['up','-d','--no-deps','--no-build','web'])
    def test_even_partial_compose_failure_rolls_back(self):
        root,release,manifest,files,sources,old,before,commands,ready_calls,execute,ready,state=self.run_release('compose')
        with self.assertRaisesRegex(remote.ReleaseError,'rolled-back-at'):remote.transition(root,release,manifest,files,sources,before,old,execute,ready,state)
        self.assertTrue(any('compose' in cmd and any(str(arg).endswith('rollback.yml') for arg in cmd) for cmd in commands));self.assertEqual(ready_calls,['old-html-digest']);self.assertEqual((root/'apps/web/src/main.tsx').read_bytes(),b'old')
    def test_failed_readiness_and_protection_roll_back(self):
        for failure in ['ready','protected']:
            root,release,manifest,files,sources,old,before,commands,ready_calls,execute,ready,state=self.run_release(failure)
            with self.assertRaisesRegex(remote.ReleaseError,'rolled-back-at'):remote.transition(root,release,manifest,files,sources,before,old,execute,ready,state)
            self.assertEqual(ready_calls[-1],'old-html-digest');self.assertEqual((root/'apps/web/src/main.tsx').read_bytes(),b'old')
    def test_existing_previous_source_is_reused_without_backup(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);release=root/'releases/previous/bundle';release.mkdir(parents=True);_,manifest,files,sources=package();(release/'source.tar.gz').write_bytes(files['source.tar.gz']);(release/'source-sha256.json').write_text(json.dumps(manifest['sources']))
            self.assertEqual(remote.previous_source(root,[str(release.parent/'activate.yml')]),sources)
    def test_symlink_parent_cannot_escape_source_root(self):
        with tempfile.TemporaryDirectory() as folder,tempfile.TemporaryDirectory() as outside:
            root=Path(folder);(root/'linked').symlink_to(outside,target_is_directory=True)
            with self.assertRaises(remote.ReleaseError):remote.write_files(root,{'linked/file':b'bad'})

if __name__=='__main__':unittest.main()
