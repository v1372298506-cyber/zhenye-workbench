"""Verify attachment archive members against an inventory from the restored database."""
import json
import re
import sys
import tarfile

UNSAFE_FILENAME_CHARACTERS = re.compile(r'[/\\\x00-\x1f\x7f]')


def safe_name(name):
    return isinstance(name, str) and name not in {'', '.', '..'} and not UNSAFE_FILENAME_CHARACTERS.search(name)


def verify(filename, inventory):
    expected = {}
    for row in inventory:
        name = row['name']
        if not safe_name(name) or name in expected or type(row['size']) is not int or row['size'] < 0:
            raise ValueError('invalid attachment inventory')
        expected[name] = row['size']

    seen, matched = set(), set()
    with tarfile.open(filename, 'r:gz') as archive:
        for member in archive:
            name = member.name.removeprefix('./')
            if member.isdir() and name in {'', '.'}:
                continue
            if not member.isfile() or not safe_name(name) or name in seen:
                raise ValueError('unsafe or duplicate attachment')
            seen.add(name)
            if name in expected and expected[name] == member.size:
                with archive.extractfile(member) as content:
                    measured = sum(len(chunk) for chunk in iter(lambda: content.read(1024 * 1024), b''))
                if measured == member.size:
                    matched.add(name)
    # Uploads made after the database dump can be present in the archive.
    return {'evidenceExpected': len(expected), 'evidenceMatched': len(matched),
            'evidenceLaterOrUnreferenced': len(seen-expected.keys())}


def main():
    if len(sys.argv) != 2:
        sys.exit(2)
    try:
        result = verify(sys.argv[1], json.load(sys.stdin))
        print(json.dumps(result))
        return int(result['evidenceMatched'] != result['evidenceExpected'])
    except (OSError, ValueError, KeyError, TypeError, tarfile.TarError):
        print('{"evidenceStatus":"FAILED"}')
        return 1


if __name__ == '__main__':
    sys.exit(main())
