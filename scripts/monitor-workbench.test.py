import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('monitor-workbench.sh')

class SnapshotMonitorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.bin = self.root / 'bin'
        self.bin.mkdir()
        self.calls = self.root / 'calls'
        self.result = self.root / 'result.json'
        self.result.write_text('{"snapshotSaved":false}')
        self.fake('date', '''case "$*" in *%F*) echo "$FAKE_DAY";; *%s*) echo "$FAKE_EPOCH";; *) echo "2026-11-02T10:00:00+08:00";; esac''')
        self.fake('docker', '''case "$*" in *printenv*) echo fixture;; esac\nexit 0''')
        self.fake('curl', '''case "$*" in *effectiveness-snapshot*) echo call >> "$CALLS_FILE"; cat "$RESULT_FILE";; esac\nexit 0''')
        self.fake('logger', 'exit 0')
        self.env = {**os.environ, 'PATH': str(self.bin)+':'+os.environ['PATH'], 'PROJECT_DIR': str(self.root),
                    'CALLS_FILE': str(self.calls), 'RESULT_FILE': str(self.result),
                    'FAKE_DAY': '2026-11-02', 'FAKE_EPOCH': '10000'}

    def tearDown(self):
        self.temp.cleanup()

    def fake(self, name, body):
        p = self.bin / name
        p.write_text('#!/bin/sh\n'+body+'\n')
        p.chmod(0o755)

    def run_monitor(self):
        return subprocess.run(['/bin/sh', str(SCRIPT)], env=self.env, capture_output=True, text=True)

    def call_count(self):
        return len(self.calls.read_text().splitlines()) if self.calls.exists() else 0

    def state(self):
        return json.loads((self.root/'backups/monitor-latest.json').read_text())

    def test_failure_is_reported_and_retried_only_after_cooldown(self):
        self.assertEqual(self.run_monitor().returncode, 1)
        self.assertEqual(self.call_count(), 1)
        self.assertEqual(self.state()['services']['effectivenessSnapshot'], 'UNHEALTHY')
        self.env['FAKE_EPOCH'] = '10300'
        self.assertEqual(self.run_monitor().returncode, 1)
        self.assertEqual(self.call_count(), 1)
        self.result.write_text('{"snapshotSaved":true}')
        self.env['FAKE_EPOCH'] = '11800'
        self.assertEqual(self.run_monitor().returncode, 0)
        self.assertEqual(self.call_count(), 2)
        self.assertEqual(self.state()['services']['effectivenessSnapshot'], 'HEALTHY')
        self.env['FAKE_EPOCH'] = '14000'
        self.assertEqual(self.run_monitor().returncode, 0)
        self.assertEqual(self.call_count(), 2)

    def test_new_day_and_invalid_attempt_timestamp_allow_retry(self):
        self.assertEqual(self.run_monitor().returncode, 1)
        self.env['FAKE_DAY'] = '2026-11-03'
        self.env['FAKE_EPOCH'] = '10001'
        self.assertEqual(self.run_monitor().returncode, 1)
        self.assertEqual(self.call_count(), 2)
        (self.root/'backups/effectiveness-snapshot-attempt.json').write_text('{"date":"2026-11-03","epoch":"bad"}')
        self.assertEqual(self.run_monitor().returncode, 1)
        self.assertEqual(self.call_count(), 3)

if __name__ == '__main__':
    unittest.main()
