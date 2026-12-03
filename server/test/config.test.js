import test from 'node:test';
import assert from 'node:assert/strict';
import { parseServerEnvironment, resolveDatabaseSslCa } from '../config.js';

test('self-registration is disabled unless explicitly enabled', () => {
  const defaults = parseServerEnvironment({});
  assert.equal(defaults.ALLOW_SELF_REGISTRATION, false);
  assert.equal(parseServerEnvironment({ ALLOW_SELF_REGISTRATION: 'true' }).ALLOW_SELF_REGISTRATION, true);
});

test('production requires a dedicated encryption key', () => {
  assert.throws(
    () => parseServerEnvironment({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://example.invalid/app',
      SESSION_SECRET: 's'.repeat(32),
      COOKIE_SECURE: 'true',
      APP_ORIGIN: 'https://example.test',
    }),
    /ENCRYPTION_KEY/,
  );
});

test('production rejects reuse of the session secret as encryption key', () => {
  const sharedSecret = 'x'.repeat(32);
  assert.throws(
    () => parseServerEnvironment({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://example.invalid/app',
      SESSION_SECRET: sharedSecret,
      ENCRYPTION_KEY: sharedSecret,
      COOKIE_SECURE: 'true',
      APP_ORIGIN: 'https://example.test',
    }),
    /must be different from SESSION_SECRET/,
  );
});

test('Vercel production requires persistent S3 storage', () => {
  assert.throws(
    () => parseServerEnvironment({
      NODE_ENV: 'production',
      VERCEL: '1',
      DATABASE_URL: 'postgres://example.invalid/app',
      SESSION_SECRET: 's'.repeat(32),
      ENCRYPTION_KEY: 'e'.repeat(32),
      COOKIE_SECURE: 'true',
      APP_ORIGIN: 'https://example.test',
    }),
    /STORAGE_DRIVER=s3 is required on Vercel/,
  );
});

test('Vercel production limits uploads to fit the function request size', () => {
  assert.throws(
    () => parseServerEnvironment({
      NODE_ENV: 'production',
      VERCEL: '1',
      DATABASE_URL: 'postgres://example.invalid/app',
      SESSION_SECRET: 's'.repeat(32),
      ENCRYPTION_KEY: 'e'.repeat(32),
      COOKIE_SECURE: 'true',
      APP_ORIGIN: 'https://example.test',
      STORAGE_DRIVER: 's3',
      S3_BUCKET: 'sprintflow',
    }),
    /MAX_UPLOAD_BYTES must be 3 MiB or less on Vercel/,
  );
});

test('the S3 driver requires credentials in the configuration', () => {
  assert.throws(
    () => parseServerEnvironment({
      STORAGE_DRIVER: 's3',
      S3_BUCKET: 'sprintflow',
    }),
    /S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required/,
  );
  const parsed = parseServerEnvironment({
    STORAGE_DRIVER: 's3',
    S3_BUCKET: 'sprintflow',
    S3_ACCESS_KEY_ID: 'key',
    S3_SECRET_ACCESS_KEY: 'secret',
  });
  assert.equal(parsed.S3_BUCKET, 'sprintflow');
});

test('the database CA certificate is resolved while the process boots', () => {
  assert.equal(resolveDatabaseSslCa(undefined), undefined);
  assert.equal(
    resolveDatabaseSslCa('-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----'),
    '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
  );
  assert.throws(() => resolveDatabaseSslCa('missing-ca.pem'), /DATABASE_SSL_CA: file not found/);
});
