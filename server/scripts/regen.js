// Regenerate a daily puzzle on the live site (wipes everyone's progress on that day).
//   npm run regen -- 1            (today is `npm run regen` with no number)
// Reads DOMAIN and ADMIN_TOKEN from ../.env; prints the new categories, never the token.
import { readFile } from 'node:fs/promises';

const env = Object.fromEntries(
  (await readFile(new URL('../../.env', import.meta.url), 'utf8'))
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);
const domain = (env.DOMAIN || '').replace(/^\w+:\/\//, '').replace(/\/.*$/, '');
if (!domain || !env.ADMIN_TOKEN) {
  console.error('need DOMAIN and ADMIN_TOKEN in .env');
  process.exit(1);
}
const base = `https://${domain}`;
const no = process.argv[2] ? Number(process.argv[2]) : (await (await fetch(`${base}/api/today`)).json()).no;

const r = await fetch(`${base}/api/admin/regenerate`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: `Bearer ${env.ADMIN_TOKEN}` },
  body: JSON.stringify({ no }),
});
const body = await r.json();
if (!r.ok) {
  console.error(`regenerate #${no} failed: ${r.status} ${body.error}`);
  process.exit(1);
}
console.log(`#${body.no} regenerated (${body.model})`);
for (const g of body.groups) console.log(`${['🟨', '🟩', '🟦', '🟪'][g.level]} ${g.name}: ${g.words.join(', ')}`);
