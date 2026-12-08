import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest

TOOL = Path(__file__).with_name('verify-workbench-evidence.py')
BACKUP_TOOL = Path(__file__).with_name('backup-workbench.sh')


class EvidenceArchiveTests(unittest.TestCase):
    def check(self, entries, inventory):
        with tempfile.TemporaryDirectory() as temp:
            archive = Path(temp)/'attachments.tar.gz'
            with tarfile.open(archive, 'w:gz') as tar:
                for name, data in entries:
                    member = tarfile.TarInfo(name)
                    member.size = len(data)
                    tar.addfile(member, io.BytesIO(data))
            result = subprocess.run([sys.executable, str(TOOL), str(archive)], input=json.dumps(inventory),
                                    capture_output=True, text=True, check=False)
            return result.returncode, json.loads(result.stdout)

    def test_checks_referenced_files_and_allows_later_uploads(self):
        result, report = self.check([('./one.png', b'1234'), ('./newer.png', b'ok'), ('without-extension', b'1')],
                                    [{'name': 'one.png', 'size': 4}, {'name': 'without-extension', 'size': 1}])
        self.assertEqual((result, report), (0, {'evidenceExpected': 2, 'evidenceMatched': 2,
                                                'evidenceLaterOrUnreferenced': 1}))

    def test_missing_file_and_wrong_size_fail(self):
        files = [('one.png', b'wrong')]
        result, report = self.check(files, [{'name':'one.png','size':4}, {'name':'absent.png','size':4}])
        self.assertEqual(result, 1)
        self.assertEqual(report['evidenceMatched'], 0)

    def test_rejects_unsafe_or_duplicate_entries(self):
        for names in [['../one.png'], ['one.png', './one.png']]:
            with self.subTest(names=names):
                result, report = self.check([(name,b'a') for name in names], [])
                self.assertEqual((result, report), (1, {'evidenceStatus':'FAILED'}))

    def test_backup_packages_the_configured_evidence_directory(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root/'docker-compose.yml').write_text('services: {}')
            (root/'source').mkdir()
            (root/'source'/'fixture.png').write_bytes(b'content')
            docker = root/'docker'
            docker.write_text("""#!/bin/sh
set -eu
shift 3
case "$1:$2:$3" in
  postgres:pg_dump:*) printf 'fixture dump' ;;
  api:sh:-c) printf '{}' ;;
  api:sh:-ceu) shift; exec "$@" ;;
  *) exit 1 ;;
esac
""")
            docker.chmod(0o700)
            pg_restore = root/'pg_restore'
            pg_restore.write_text('#!/bin/sh\nexit 0\n')
            pg_restore.chmod(0o700)
            env={**os.environ,'PATH':f"{root}:{os.environ['PATH']}",'PROJECT_DIR':str(root),
                 'EVIDENCE_DIR':str(root/'source')}
            subprocess.run([str(BACKUP_TOOL)], env=env, capture_output=True, check=True)
            record=json.loads((root/'backups'/'latest.json').read_text())
            with tarfile.open(Path(record['backup'])/'evidence.tar.gz') as tar:
                self.assertEqual(tar.extractfile('./fixture.png').read(), b'content')


if __name__ == '__main__':
    unittest.main()
