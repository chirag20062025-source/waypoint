import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const source = 'https://raw.githubusercontent.com/microsoft/playwright/v1.64.1/utils/docker/seccomp_profile.json';
const sha256 = 'cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849';
const response = await fetch(source, { redirect: 'error', signal: AbortSignal.timeout(10000) });
if (!response.ok) throw new Error('The Playwright seccomp profile returned HTTP ' + response.status);
const policy = Buffer.from(await response.arrayBuffer());
if (createHash('sha256').update(policy).digest('hex') !== sha256) throw new Error('The seccomp profile hash did not match.');
await writeFile(new URL('chromium-seccomp.json', import.meta.url), policy);
console.log('Verified chromium-seccomp.json');
