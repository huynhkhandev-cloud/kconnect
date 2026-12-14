import assert from 'node:assert/strict';
import test from 'node:test';
import { scanTextForSecrets } from '../../../scripts/secret-scan.mjs';

test('NFR-SEC secret scanner catches fake AWS keys, private keys, and DB creds, while allowing .env.example', () => {
  const fakeAwsKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
  const awsFindings = scanTextForSecrets(
    `const key = "${fakeAwsKey}";\n`,
    'apps/api/src/leak.util.ts',
  );
  assert.ok(awsFindings.some((f) => f.ruleId === 'aws-access-key-id'));

  const fakePem = ['-----BEGIN ', 'PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----'].join('');
  const pemFindings = scanTextForSecrets(fakePem, 'apps/api/src/key.util.ts');
  assert.ok(pemFindings.some((f) => f.ruleId === 'private-key'));

  const fakeMongo = 'MONGODB_URI=mongodb+srv://admin:supersecret@cluster.example.net/kconnect';
  const mongoFindings = scanTextForSecrets(fakeMongo, 'apps/api/src/db.config.ts');
  assert.ok(mongoFindings.some((f) => f.ruleId === 'mongodb-uri-credentials'));

  const envExampleFindings = scanTextForSecrets(
    'MONGODB_URI=mongodb+srv://<user>:<password>@cluster.example.net/kconnect_dev\n',
    'apps/api/.env.example',
  );
  assert.deepEqual(envExampleFindings, []);
});
