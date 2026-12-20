import { chownSync, mkdirSync, statSync } from 'node:fs';

// Match the owner of the bind mount without changing ownership of existing user data.
const dir = '/app/aeo-ts-data';
mkdirSync(dir, {recursive:true, mode:0o700});
if (process.getuid() === 0) {
  const {uid,gid} = statSync(dir);
  if (uid === 0) chownSync(dir, 1000, 1000);
  process.setgroups([]);
  process.setgid(uid === 0 ? 1000 : gid);
  process.setuid(uid || 1000);
}
process.umask(0o077);
await import('./start.mjs');
