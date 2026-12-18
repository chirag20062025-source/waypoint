import assert from 'node:assert/strict';
const base='http://127.0.0.1:8080/api/';
async function api(path,method='GET'){
  const r=await fetch(base+path,{method,headers:{authorization:'Bearer '+process.env.WAYPOINT_OWNER_TOKEN},signal:AbortSignal.timeout(40000)});
  assert.ok(r.ok,path+' returned HTTP '+r.status);
  return r;
}
const studio=await (await api('studio')).json();
assert.ok(studio.durable);
const {id}=await (await api('session','POST')).json();
try {
  const frame=await api('session/'+id+'/frame');
  assert.equal(frame.headers.get('content-type'),'image/jpeg');
  assert.ok((await frame.arrayBuffer()).byteLength>1000);
} finally {await api('session/'+id,'DELETE');}
console.log('Storage and sandboxed browser verified. Draft/history count:',studio.jobs.length);
