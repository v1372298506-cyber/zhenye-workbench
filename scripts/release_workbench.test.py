import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import release_workbench_remote as remote

API='apps/api/src/data-center/weekly-query.ts'


def packed(contents):
    output=io.BytesIO()
    with tarfile.open(fileobj=output,mode='w:gz') as tar:
        for name,value in contents.items():
            item=tarfile.TarInfo(name)
            item.size=len(value)
            tar.addfile(item,io.BytesIO(value))
    return output.getvalue()


def bundle(path=API, content=b'new', **extra):
    meta={'version':365,'revision':'a'*40,'bases':{'api':'b'*40},
          'sources':{path:{'service':'api','old':remote.sha(b'old'),'new':remote.sha(b'new')}}}
    return packed({'manifest.json':json.dumps(meta).encode(),'patch/'+path:content,**extra})


class ReleaseValidation(unittest.TestCase):
    def test_validates_service_scope_and_digests(self):
        data=bundle()
        meta,files,_,_=remote.validate(data,remote.sha(data))
        self.assertEqual(list(meta['bases']),['api'])
        self.assertEqual(files['patch/'+API],b'new')
        for invalid in (bundle(content=b'different'),bundle('apps/web/unsafe.ts'),
                        bundle('apps/api/src/example.test.ts'),bundle(**{'extra':b'a'})):
            with self.assertRaises(remote.ReleaseError):
                remote.validate(invalid,remote.sha(invalid))
        with self.assertRaises(remote.ReleaseError):
            remote.validate(data,'0'*64)

    def test_web_rollback_writes_a_snapshot_the_web_only_tool_can_read(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            stage=root/'releases'/'previous'/'rollback'
            stage.mkdir(parents=True)
            values={'apps/web/src/App.tsx':b'source'}
            remote.save_web_rollback(stage,values)
            self.assertEqual(remote.previous_source(root,[str(stage/'compose.yml')]),values)


class ReleaseTransition(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name).resolve()
        self.folder=self.root/'releases'/'candidate'
        self.folder.mkdir(parents=True)
        self.addCleanup(patch.stopall)
        patch.object(remote,'ROOT',self.root).start()
        self.states={'api':'old-api','web':'old-web'}
        self.fail_switch=None
        self.switches=[]
        patch.object(remote,'state',side_effect=lambda s:{'image':self.states[s],'health':'healthy'}).start()
        patch.object(remote,'protected',return_value={'independent-service':'unchanged'}).start()
        patch.object(remote,'available',return_value=None).start()
        patch.object(remote,'emit',return_value=None).start()
        patch.object(remote,'switch',side_effect=self.switch).start()
        self.record={
            'services':['api','web'],'configs':{'api':[],'web':[]},
            'images':{mode:{s:f'{mode}-{s}' for s in self.states} for mode in ('old','new')},
            'assets':{'old':{},'new':{}},
            'sources':{API:{'old':remote.sha(b'old'),'new':remote.sha(b'new')}},
        }
        remote.write_files(self.root,{API:b'old'})
        remote.write_files(self.folder,{'old/'+API:b'old','new/'+API:b'new'})

    def switch(self, service, configs, override):
        version='new' if override.name=='activate.yml' else 'old'
        self.switches.append((service,version))
        self.states[service]=f'{version}-{service}'
        if self.fail_switch==(service,version):
            raise remote.ReleaseError('switch-failed-after-container-was-replaced')

    def test_activation_and_rollback_restore_both_services_and_sources(self):
        remote.transition(self.folder,self.record,'new','old')
        self.assertEqual(self.states,{'api':'new-api','web':'new-web'})
        self.assertEqual((self.root/API).read_bytes(),b'new')
        remote.transition(self.folder,self.record,'old','new')
        self.assertEqual(self.states,{'api':'old-api','web':'old-web'})
        self.assertEqual((self.root/API).read_bytes(),b'old')

    def test_handles_compose_failure_after_it_already_changed_the_container(self):
        self.fail_switch=('web','new')
        with self.assertRaisesRegex(remote.ReleaseError,'switch-failed'):
            remote.transition(self.folder,self.record,'new','old')
        self.assertEqual(self.switches,[('api','new'),('web','new'),('web','old'),('api','old')])
        self.assertEqual((self.root/API).read_bytes(),b'old')

    def test_active_revision_or_source_drift_stops_before_switch(self):
        self.states['web']='unrelated-web'
        with self.assertRaisesRegex(remote.ReleaseError,'active-image-drift'):
            remote.transition(self.folder,self.record,'new','old')
        self.states['web']='old-web'
        (self.root/API).write_bytes(b'unrelated')
        with self.assertRaisesRegex(remote.ReleaseError,'source-drift'):
            remote.transition(self.folder,self.record,'new','old')
        self.assertEqual(self.switches,[])

    def test_failure_during_source_write_restores_previous_contents(self):
        real_apply=remote.apply
        def fail_after_write(values):
            real_apply(values)
            if values[API]==b'new':
                raise OSError('source update failed')
        with patch.object(remote,'apply',side_effect=fail_after_write):
            with self.assertRaisesRegex(remote.ReleaseError,'OSError'):
                remote.transition(self.folder,self.record,'new','old')
        self.assertEqual((self.root/API).read_bytes(),b'old')
        self.assertEqual(self.states,{'api':'old-api','web':'old-web'})


if __name__=='__main__':
    unittest.main()
