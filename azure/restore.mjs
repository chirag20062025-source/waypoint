import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const source=process.argv[2] || '/seed.sqlite';
const target=join(process.env.WAYPOINT_STUDIO_DIR,'studio.sqlite');
assert.ok(!existsSync(target),'Refusing to overwrite an existing studio');
const db=new DatabaseSync(source,{readOnly:true});
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
const state=JSON.parse(db.prepare('SELECT data FROM state WHERE id=1').get().data);
assert.deepEqual(Object.keys(state.profiles).sort(),['gaming','motivation','sports']);
for (const p of Object.values(state.profiles)) assert.ok(!p.running&&!p.automation&&!Object.keys(p.accounts).length);
assert.equal(state.jobs.length,3);
for (const job of state.jobs) {
  assert.equal(job.status,'held');
  assert.equal(createHash('sha256').update(db.prepare('SELECT video FROM media WHERE id=?').get(job.id).video).digest('hex'),job.hash);
}
db.close();
copyFileSync(source,target,constants.COPYFILE_EXCL);
console.log('Restored three held drafts without credentials or running publishers.');
