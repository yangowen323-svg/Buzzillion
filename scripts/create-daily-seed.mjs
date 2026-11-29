import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const path = '.env.daily-seed';
try {
  await writeFile(path, 'DAILY_CHALLENGE_SEED=' + randomBytes(32).toString('hex') + '\n',
    { mode: 0o600, flag: 'wx' });
  console.log('Created .env.daily-seed with owner-only permissions.');
} catch (error) {
  if (error.code === 'EEXIST') {
    console.error('.env.daily-seed already exists. Keep it for a stable Daily seed.');
  } else {
    console.error('Could not create .env.daily-seed.');
  }
  process.exitCode = 1;
}
