export function buildCredentialTestEnvironment(config) {
  if (!config || typeof config !== 'object') {
    throw new TypeError('Credential configuration is required');
  }

  const required = [
    'ADMIN_EMAIL',
    'ADMIN_PASSWORD',
    'JWT_SECRET',
  ];

  for (const key of required) {
    if (
      typeof config[key] !== 'string' ||
      config[key].trim() === ''
    ) {
      throw new TypeError(`Missing required credential: ${key}`);
    }
  }

  return {
    NODE_ENV: 'test',
    DISABLE_SMTP_IN_TEST: 'true',

    ADMIN_EMAIL: config.ADMIN_EMAIL,
    ADMIN_PASSWORD: config.ADMIN_PASSWORD,
    JWT_SECRET: config.JWT_SECRET,

    MONGODB_URI: 'mongodb://127.0.0.1:27099/novacart-test',

    PAYPAL_ENV: 'sandbox',
    PAYPAL_CLIENT_ID: 'test-client-id',
    PAYPAL_CLIENT_SECRET: 'test-client-secret',
    PAYPAL_WEBHOOK_ID: 'test-webhook-id',
    PAYPAL_PAYEE_EMAIL: 'payments@example.invalid',

    CLOUDINARY_NAME: 'test-cloud',
    CLOUDINARY_API_KEY: 'test-api-key',
    CLOUDINARY_SECRET_KEY: 'test-cloud-secret',

    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1',
    SMTP_USER: 'test-smtp-user',
    SMTP_PASS: 'test-smtp-password',
    EMAIL_FROM: 'test@example.invalid',

    FRONTEND_URL: 'http://localhost:5173',
    ADMIN_URL: 'http://localhost:5174',
    CORS_EXTRA_ORIGINS: '',

    DOTENV_CONFIG_PATH: '/dev/null',
    DOTENV_CONFIG_OVERRIDE: 'false',
    DOTENV_CONFIG_QUIET: 'true',
  };
}
