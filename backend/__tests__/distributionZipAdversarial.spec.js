import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from '@jest/globals';

import {
  mkdtempSync,
  realpathSync,
  rmSync,
} from 'node:fs';

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  verifyDistributionZip,
} from '../scripts/lib/distribution-zip.mjs';

function blobId(content) {
  const bytes = Buffer.from(content);

  return createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
}

function expectedEntry(path, content) {
  return {
    path,
    oid: blobId(content),
    regular: true,
    type: 'blob',
    mode: '100644',
  };
}

const FIXTURE_GENERATOR = `
import json
import sys
import warnings
import zipfile

warnings.filterwarnings("ignore", category=UserWarning)

destination = sys.argv[1]
entries = json.loads(sys.argv[2])

with zipfile.ZipFile(
    destination,
    "w",
    compression=zipfile.ZIP_DEFLATED
) as archive:
    for item in entries:
        entry = zipfile.ZipInfo(item["path"])
        entry.create_system = 3
        entry.external_attr = item.get(
            "mode", 0o100644
        ) << 16

        entry.compress_type = zipfile.ZIP_DEFLATED

        archive.writestr(
            entry,
            item.get("content", "")
        )
`;

describe('Adversarial distribution ZIP verification', () => {
  let sandbox;
  let archivePath;

  beforeEach(() => {
    sandbox = realpathSync(
      mkdtempSync(
        join(tmpdir(), 'novacart-adversarial-zip-')
      )
    );

    archivePath = join(sandbox, 'fixture.zip');
  });

  afterEach(() => {
    if (sandbox) {
      rmSync(sandbox, {
        recursive: true,
        force: true,
      });
    }
  });

  function build(entries) {
    execFileSync(
      'python3',
      [
        '-c',
        FIXTURE_GENERATOR,
        archivePath,
        JSON.stringify(entries),
      ],
      {
        stdio: 'pipe',
        timeout: 30000,
      }
    );
  }

  function verify(entries) {
    return verifyDistributionZip({
      archivePath,
      entries,
    });
  }

  it('accepts a valid independently generated ZIP', async () => {
    build([
      {
        path: 'app.js',
        content: 'synthetic fixture',
      },
    ]);

    const result = await verify([
      expectedEntry('app.js', 'synthetic fixture'),
    ]);

    expect(result.verifiedFiles).toBe(1);
  });

  it('rejects duplicate ZIP file entries', async () => {
    build([
      { path: 'app.js', content: 'fixture' },
      { path: 'app.js', content: 'fixture' },
    ]);

    await expect(
      verify([
        expectedEntry('app.js', 'fixture'),
      ])
    ).rejects.toThrow();
  });

  it.each([
    '../outside.txt',
    'backend/../../outside.txt',
    '/absolute.txt',
    'C:/Windows/example.txt',
    'backend\\..\\outside.txt',
    '.git/config',
  ])('rejects unsafe ZIP entry paths: %s', async (path) => {
    build([
      {
        path,
        content: 'synthetic fixture',
      },
    ]);

    await expect(
      verify([])
    ).rejects.toThrow();
  });

  it('rejects symbolic links even when content hashes match', async () => {
    build([
      {
        path: 'linked.txt',
        content: 'target.txt',
        mode: 0o120777,
      },
    ]);

    await expect(
      verify([
        expectedEntry(
          'linked.txt',
          'target.txt'
        ),
      ])
    ).rejects.toThrow();
  });

  it('rejects unsupported special file types', async () => {
    build([
      {
        path: 'special.txt',
        content: '',
        mode: 0o010644,
      },
    ]);

    await expect(
      verify([
        expectedEntry('special.txt', ''),
      ])
    ).rejects.toThrow();
  });

  it('rejects duplicate directory entries', async () => {
    build([
      {
        path: 'backend/',
        mode: 0o040755,
      },
      {
        path: 'backend/',
        mode: 0o040755,
      },
      {
        path: 'backend/app.js',
        content: 'fixture',
      },
    ]);

    await expect(
      verify([
        expectedEntry(
          'backend/app.js',
          'fixture'
        ),
      ])
    ).rejects.toThrow();
  });

  it('rejects unexpected empty directories', async () => {
    build([
      {
        path: 'unexpected/',
        mode: 0o040755,
      },
      {
        path: 'app.js',
        content: 'fixture',
      },
    ]);

    await expect(
      verify([
        expectedEntry('app.js', 'fixture'),
      ])
    ).rejects.toThrow();
  });

  it('rejects a directory containing unexpected data', async () => {
    build([
      {
        path: 'backend/',
        content: 'unexpected content',
        mode: 0o040755,
      },
      {
        path: 'backend/app.js',
        content: 'fixture',
      },
    ]);

    await expect(
      verify([
        expectedEntry(
          'backend/app.js',
          'fixture'
        ),
      ])
    ).rejects.toThrow();
  });

  it('rejects file and directory path conflicts', async () => {
    build([
      {
        path: 'backend',
        content: 'unexpected file',
      },
      {
        path: 'backend/',
        mode: 0o040755,
      },
      {
        path: 'backend/app.js',
        content: 'fixture',
      },
    ]);

    await expect(
      verify([
        expectedEntry(
          'backend/app.js',
          'fixture'
        ),
      ])
    ).rejects.toThrow();
  });

  it('rejects modified bytes even when file sizes match', async () => {
    build([
      {
        path: 'app.js',
        content: 'BBBB',
      },
    ]);

    await expect(
      verify([
        expectedEntry('app.js', 'AAAA'),
      ])
    ).rejects.toThrow();
  });

  it('accepts valid archive paths containing spaces', async () => {
    build([
      {
        path: 'source file.txt',
        content: 'fixture',
      },
    ]);

    const result = await verify([
      expectedEntry(
        'source file.txt',
        'fixture'
      ),
    ]);

    expect(result.verifiedFiles).toBe(1);
  });
});
