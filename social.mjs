import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

export const platforms = ['youtube', 'instagram'];
const google = 'https://www.googleapis.com/youtube/v3';
const instagram = 'https://graph.instagram.com';
const bearer = token => ({ authorization: 'Bearer ' + token });
const form = values => ({ method: 'POST', body: new URLSearchParams(values) });

export function socialProviders(env, request = fetch) {
  const local=env.WAYPOINT_LOCAL_STUDIO==='1';
  const origin = local?'http://127.0.0.1:8747':env.WAYPOINT_PUBLIC_URL;
  const fb='https://graph.facebook.com/'+(env.INSTAGRAM_API_VERSION||'v26.0');
  const graph = instagram + '/' + env.INSTAGRAM_API_VERSION;
  const redirect = platform => origin + '/oauth/' + platform;
  const available = platform => local ? (platform==='instagram'||(platform==='youtube'&&Boolean(env.YOUTUBE_CLIENT_ID&&env.YOUTUBE_CLIENT_SECRET))) : Boolean(/^https:\/\/[a-z0-9.-]+$/i.test(origin) && (platform === 'youtube'
    ? env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET
    : env.INSTAGRAM_CLIENT_ID && env.INSTAGRAM_CLIENT_SECRET && /^v\d+\.\d+$/.test(env.INSTAGRAM_API_VERSION)));

  async function call(url, options = {}) {
    const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(90000), ...options });
    if (!response.ok) throw new Error('Provider HTTP ' + response.status);
    return response.json();
  }

  function begin(platform, state) {
    if (!platforms.includes(platform) || !available(platform)) throw new Error('Provider setup required');
    const youtube = platform === 'youtube';
    if(local&&!youtube) return {url:null,verifier:'local'};
    const verifier = randomBytes(32).toString('base64url');
    const url = new URL(youtube ? 'https://accounts.google.com/o/oauth2/v2/auth' : 'https://www.instagram.com/oauth/authorize');
    url.search = new URLSearchParams({
      state, response_type: 'code', redirect_uri: redirect(platform),
      ...(youtube ? {
        client_id: env.YOUTUBE_CLIENT_ID, access_type: 'offline', prompt: 'select_account consent',
        scope: 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload',
        code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url')
      } : {
        client_id: env.INSTAGRAM_CLIENT_ID, force_authentication: '1',
        scope: 'instagram_business_basic,instagram_business_content_publish'
      })
    });
    return { url: url.href, verifier };
  }

  async function identity(platform, token) {
    const options = { headers: bearer(token) };
    if (platform === 'youtube') {
      const data = await call(google + '/channels?part=snippet&mine=true', options);
      if (data.items?.length !== 1) throw new Error('Choose a single YouTube channel.');
      return { id: data.items[0].id, name: data.items[0].snippet.title };
    }
    const user = await call(graph + '/me?fields=user_id,username', options);
    if (!user.user_id || !user.username) throw new Error('Choose a professional Instagram account.');
    return { id: String(user.user_id), name: '@' + user.username };
  }

  async function igIdentity(id,token) {
    if(!/^\d{5,30}$/.test(id)||typeof token!=='string'||!token.trim())throw Error('Invalid Instagram details');
    const data=await call(fb+'/'+id+'?fields=id,username',{headers:bearer(token)});
    if(data.id!==id||!data.username)throw Error('Instagram account mismatch');
    return {id,name:'@'+data.username};
  }
  async function connect(platform, code, verifier) {
    if(local && platform==='instagram'){
      if(verifier!=='local'||typeof code!=='object')throw Error('Use the local connection form');
      return {...await igIdentity(code.id,code.token),token:code.token};
    }
    const common = { code, redirect_uri: redirect(platform), grant_type: 'authorization_code' };
    if (platform === 'youtube') {
      const data = await call('https://oauth2.googleapis.com/token', form({ ...common,
        client_id: env.YOUTUBE_CLIENT_ID, client_secret: env.YOUTUBE_CLIENT_SECRET, code_verifier: verifier }));
      if (!data.refresh_token) throw new Error('Offline authorization required.');
      return { ...await identity(platform, data.access_token), token: data.refresh_token };
    }
    const short = await call('https://api.instagram.com/oauth/access_token', form({ ...common,
      client_id: env.INSTAGRAM_CLIENT_ID, client_secret: env.INSTAGRAM_CLIENT_SECRET }));
    const params = new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: env.INSTAGRAM_CLIENT_SECRET,
      access_token: short.access_token });
    const long = await call(instagram + '/access_token?' + params);
    return { ...await identity(platform, long.access_token), token: long.access_token };
  }

  async function publish(platform, account, job, bytes, mediaUrl, signal) {
    const youtube = platform === 'youtube';
    const token = youtube ? (await call('https://oauth2.googleapis.com/token', form({
      grant_type: 'refresh_token', client_id: env.YOUTUBE_CLIENT_ID,
      client_secret: env.YOUTUBE_CLIENT_SECRET, refresh_token: account.token
    }))).access_token : account.token;
    const current = local&&!youtube ? await igIdentity(account.id,token) : await identity(platform, token);
    if (current.id !== account.id) throw new Error('Destination changed.');
    const headers = bearer(token);
    const caption = job.title + '\n' + job.description;
    if (youtube) {
      const boundary = randomBytes(20).toString('hex');
      const metadata = { snippet: { title: job.title, description: job.description },
        status: { privacyStatus: 'public', selfDeclaredMadeForKids: job.kids } };
      const body = Buffer.concat([Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
        JSON.stringify(metadata) + '\r\n--' + boundary + '\r\nContent-Type: video/mp4\r\n\r\n'), bytes,
        Buffer.from('\r\n--' + boundary + '--\r\n')]);
      const data = await call('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status',
        { method: 'POST', headers: { ...headers, 'content-type': 'multipart/related; boundary=' + boundary }, body, signal });
      if(local && data.id)return {id:data.id,url:data.status?.privacyStatus==='public'?'https://www.youtube.com/shorts/'+data.id:null};
      return data.id;
    }
    const api=local?fb:graph;
    const post = (path, values) => call(api + '/' + account.id + path, { ...form(values), headers, signal });
    const container = await post('/media', { media_type:'REELS', ...(local?{upload_type:'resumable'}:{video_url:mediaUrl}), caption });
    if (!/^\d+$/.test(container.id)) throw new Error('Invalid Instagram container');
    if(local){
      const endpoint='https://rupload.facebook.com/ig-api-upload/'+(env.INSTAGRAM_API_VERSION||'v26.0')+'/'+container.id;
      if(container.uri && container.uri!==endpoint) throw Error('Unexpected upload location');
      const result=await call(endpoint,{method:'POST',signal,body:bytes,
        headers:{Authorization:'OAuth '+token,offset:'0',file_size:String(bytes.length),'Content-Type':'application/octet-stream'}});
      if(!result.success) throw Error('Instagram upload failed');
    }
    for (let attempt = 0; attempt < 40; attempt++) {
      const status = await call(api + '/' + container.id + '?fields=status_code', { headers, signal });
      if (status.status_code === 'FINISHED'){
        const {id}=await post('/media_publish',{creation_id:container.id});
        if(!local || !id)return id;
        const media=await call(api+'/'+id+'?fields=permalink,timestamp',{headers,signal}).catch(()=>null);
        return {id,url:media?.permalink,at:Date.parse(media?.timestamp)};
      }
      if (status.status_code !== 'IN_PROGRESS') break;
      await wait(5000, undefined, { signal });
    }
    throw new Error('Instagram processing did not finish.');
  }
  return { available, begin, connect, publish };
}
