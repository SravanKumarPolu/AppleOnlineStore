import {
  describe,
  it,
  expect,
} from '@jest/globals';

import {
  parseDistributionArguments,
} from '../scripts/lib/distribution-cli.mjs';

describe('Distribution CLI argument validation', () => {
  it('defaults to check mode', () => {
    expect(parseDistributionArguments([]))
      .toEqual({
        check: true,
        help: false,
        root: undefined,
        out: undefined,
      });
  });

  it('accepts explicit check mode', () => {
    expect(
      parseDistributionArguments(['--check']).check
    ).toBe(true);
  });

  it('accepts archive output mode', () => {
    const result = parseDistributionArguments([
      '--out',
      'release.zip',
    ]);

    expect(result.out).toBe('release.zip');
    expect(result.check).toBe(false);
  });

  it('accepts an explicit repository root', () => {
    const result = parseDistributionArguments([
      '--root',
      '/synthetic/repository',
      '--check',
    ]);

    expect(result.root)
      .toBe('/synthetic/repository');

    expect(result.check).toBe(true);
  });

  it('accepts a root and archive output', () => {
    const result = parseDistributionArguments([
      '--root',
      '/synthetic/repository',
      '--out',
      'release.zip',
    ]);

    expect(result.root)
      .toBe('/synthetic/repository');

    expect(result.out).toBe('release.zip');
  });

  it('accepts paths containing spaces', () => {
    const result = parseDistributionArguments([
      '--out',
      '/synthetic/release archive.zip',
    ]);

    expect(result.out)
      .toBe('/synthetic/release archive.zip');
  });

  it.each([
    ['--help'],
    ['-h'],
  ])('accepts help option %s', (flag) => {
    expect(
      parseDistributionArguments([flag]).help
    ).toBe(true);
  });

  it.each([
    [['--unknown']],
    [['unexpected']],
    [['--root']],
    [['--out']],
    [['--root', '']],
    [['--out', '   ']],
    [['--out', '--check']],
    [['--root', '--help']],
    [['--check', '--check']],
    [['--help', '-h']],
    [['--out', 'a.zip', '--out', 'b.zip']],
    [['--root', '/a', '--root', '/b']],
    [['--check', '--out', 'release.zip']],
    [['--help', '--check']],
    [['--out', 'release\0.zip']],
    [['--out', 'release\n.zip']],
    [['--root', 123]],
    [[null]],
  ])('rejects invalid CLI arguments: %p', (args) => {
    expect(() =>
      parseDistributionArguments(args)
    ).toThrow();
  });

  it.each([
    [null],
    [undefined],
    [{}],
    ['--check'],
  ])('rejects invalid argument containers: %p', (args) => {
    expect(() =>
      parseDistributionArguments(args)
    ).toThrow(TypeError);
  });
});
