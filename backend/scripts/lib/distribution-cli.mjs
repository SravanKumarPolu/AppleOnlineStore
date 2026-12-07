export function parseDistributionArguments(args) {
  if (!Array.isArray(args)) {
    throw new TypeError('Invalid distribution arguments');
  }

  const options = {
    check: false,
    help: false,
    root: undefined,
    out: undefined,
  };

  const seen = new Set();

  for (let index = 0; index < args.length; index++) {
    const argument = args[index];

    if (typeof argument !== 'string') {
      throw new TypeError('Invalid CLI argument');
    }

    const flag = argument === '-h'
      ? '--help'
      : argument;

    if (seen.has(flag)) {
      throw new Error('Duplicate distribution argument');
    }

    seen.add(flag);

    switch (flag) {
      case '--help':
        options.help = true;
        break;

      case '--check':
        options.check = true;
        break;

      case '--root':
      case '--out': {
        const value = args[++index];

        if (
          typeof value !== 'string' ||
          value.trim() === '' ||
          value.startsWith('-') ||
          /[\x00-\x1f\x7f]/.test(value)
        ) {
          throw new Error('Invalid distribution argument value');
        }

        const key = flag === '--root'
          ? 'root'
          : 'out';

        options[key] = value;
        break;
      }

      default:
        throw new Error('Unsupported distribution argument');
    }
  }

  if (options.check && options.out !== undefined) {
    throw new Error('Conflicting distribution operations');
  }

  if (options.help && seen.size > 1) {
    throw new Error('Help must be requested separately');
  }

  if (!options.help && options.out === undefined) {
    options.check = true;
  }

  return options;
}
