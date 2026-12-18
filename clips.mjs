import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const run = (file,args,options) => execute(file,args,{...options,windowsHide:true});
const maximum = 32 * 1024 * 1024;
const invalid = message => Object.assign(new Error(message), { status: 400 });
const topics = new Map([
  ['football', 'soccer highlights'], ['basketball', 'basketball highlights'],
  ['american', 'American football highlights'], ['tennis', 'tennis highlights'],
  ['gaming', 'gaming streamer highlights | IShowSpeed | Kai Cenat'],
  ['motivation', 'motivational speeches']
]);

export async function discoverClips(topic, days, apiKey, request = fetch) {
  if (!topics.has(topic) || ![1, 7].includes(days)) throw invalid('Select a topic and time period.');
  const query = topics.get(topic) + ' -cricket -IPL';
  if (!apiKey) return { configured: false, query, items: [] };
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.search = new URLSearchParams({
    part: 'snippet', type: 'video', q: query, order: 'viewCount', maxResults: '12',
    videoLicense: 'creativeCommon', safeSearch: 'strict',
    publishedAfter: new Date(Date.now() - days * 86400000).toISOString()
  });
  const res = await request(url, {
    headers: { 'X-Goog-Api-Key': apiKey }, signal: AbortSignal.timeout(8000), redirect: 'error'
  });
  if (!res.ok) throw Object.assign(new Error('YouTube search is unavailable. Check the API key and quota.'), { status: 502 });
  const { items } = await res.json();
  const results = [];
  for (const { id, snippet } of items || []) {
    if (!/^[\w-]{11}$/.test(id?.videoId || '') || !snippet?.title) continue;
    if (/\b(cricket|ipl|wicket|batsman|t20)\b/i.test([snippet.title, snippet.channelTitle, snippet.description].join(' '))) continue;
    results.push({ video: id.videoId, channel: snippet.channelTitle, title: snippet.title });
  }
  return { configured: true, query, items: results };
}
const sourceOptions = ['-nostdin','-v','error','-protocol_whitelist','file','-f','mov','-enable_drefs','0'];

// Sample twice a second. A moving sum prefers sustained action over one hard cut.
export function bestStart(samples, duration) {
  const width = Math.ceil(duration * 2);
  let sum = 0;
  let best = 0;
  let start = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i];
    if (i >= width) sum -= samples[i - width];
    if (i >= width - 1 && sum > best) {
      best = sum;
      start = (i + 1 - width) / 2;
    }
  }
  return start;
}

function stamp(seconds) {
  const ms = Math.round(seconds * 1000);
  return new Date(ms).toISOString().slice(11,23).replace('.',',');
}

export function subtitlesFor(segments) {
  if (!Array.isArray(segments)) return '';
  return segments.filter(s => Number.isFinite(s.start) && Number.isFinite(s.end) &&
    s.start >= 0 && s.end > s.start && s.end < 180 && typeof s.text === 'string' && s.text.trim())
    .map((s,i) => [i+1, stamp(s.start)+' --> '+stamp(s.end),
      s.text.replace(/[{}<>\\\r\n]/g,' ').trim()].join('\n')).join('\n\n');
}

async function transcribe(src, start, duration, signal, key) {
  const audio = join(dirname(src),'speech.wav');
  await run('ffmpeg',[...sourceOptions,'-ss',String(start),'-i',src,'-t',String(duration),
    '-map','0:a:0','-ac','1','-ar','16000',audio],{signal,timeout:20000});
  const form = new FormData();
  form.set('file',new Blob([await readFile(audio)],{type:'audio/wav'}),'speech.wav');
  form.set('model','whisper-large-v3-turbo');
  form.set('response_format','verbose_json');
  const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions',{
    method:'POST',headers:{authorization:'Bearer '+key},body:form,redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])
  });
  if (!response.ok) throw invalid('Speech transcription failed. Check your Groq configuration and quota.');
  const srt = subtitlesFor((await response.json()).segments);
  if (!srt) throw invalid('No speech detected. Try a clip with dialogue.');
  await writeFile(join(dirname(src),'speech.srt'),srt);
}

async function highlight(src, dst, duration, signal, captionKey, headline) {
  const input = headline ? ['-nostdin','-v','error','-protocol_whitelist','file','-f','matroska'] : sourceOptions;
  const options = { timeout: 35000, killSignal: 'SIGKILL', signal };
  const analysis = await run('ffmpeg', [...input, '-threads','2','-i',src,
    '-t','600','-an','-vf','fps=2,scale=160:90,signalstats,metadata=print:key=lavfi.signalstats.YDIF:file=-',
    '-f','null','-'], options);
  const samples = Array.from(analysis.stdout.matchAll(/lavfi\.signalstats\.YDIF=([\d.]+)/g),
    match => Math.min(50, Number(match[1])));
  if (!samples.length) throw invalid('No video frames found.');
  const start = bestStart(samples, duration);
  if (captionKey) await transcribe(src,start,duration,signal,captionKey);
  const subtitles = captionKey ? ",subtitles=speech.srt:force_style='FontSize=16,Bold=1,Outline=2,MarginV=35'" : '';
  let overlay = '';
  if (headline) {
    await writeFile(join(dirname(src),'headline.txt'),headline);
    const font=process.platform==='win32'?'font=Arial':'fontfile=/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf';
    overlay = ',drawtext='+font+':textfile=headline.txt:expansion=none:fontsize=34:fontcolor=white:x=(w-tw)/2:y=h*0.74:box=1:boxcolor=black@0.70:boxborderw=12';
  }
  const layout = [
    '[0:v:0]split=2[background][subject]',
    '[background]scale=180:320:force_original_aspect_ratio=increase,crop=180:320,boxblur=8:2,scale=720:1280,setsar=1[back]',
    '[subject]scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[front]',
    '[back][front]overlay=(W-w)/2:(H-h)/2:shortest=1,format=yuv420p'+subtitles+overlay+'[vertical]'
  ].join(';');
  await run('ffmpeg', [...input, '-threads','2','-ss',String(start),'-i',src,
    '-filter_complex_threads','1','-filter_complex',layout,'-map','[vertical]',...(headline?['-an']:['-map','0:a:0?']),
    '-t',String(duration),'-r','30','-map_metadata','-1','-map_chapters','-1',
    '-c:v','libx264','-threads','2','-preset','ultrafast','-crf','23','-maxrate','4M','-bufsize','8M',
    '-c:a','aac','-b:a','128k','-movflags','+faststart',dst], {...options, cwd:dirname(src), timeout: 90000});
  return start;
}

export async function renderHighlight(bytes,duration,signal,captionKey,headline) {
  const dir = await mkdtemp(join(tmpdir(),'waypoint-auto-'));
  try {
    const src=join(dir,'input.mp4'), dst=join(dir,'vertical.mp4');
    await writeFile(src,bytes);
    await highlight(src,dst,duration,signal,captionKey,headline);
    return await readFile(dst);
  } finally { await rm(dir,{recursive:true,force:true}); }
}

export async function trimClip(req, res) {
  const automatic = req.headers['x-clip-mode'] === 'highlight';
  const captions = automatic && req.headers['x-clip-subtitles'] === 'yes';
  if (captions && !process.env.GROQ_API_KEY) throw invalid('Connect GROQ_API_KEY on the server or turn off subtitles.');
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  const start = Number(req.headers['x-clip-start']);
  const duration = Number(req.headers['x-clip-duration']);
  if (req.headers['content-type'] !== 'video/mp4' || !Number.isFinite(start) || start < 0 ||
      !Number.isFinite(duration) || duration < 1 || duration > 120) throw invalid('Choose an MP4 and a duration of 1–120 seconds.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maximum) { req.resume(); throw invalid('Choose an MP4 smaller than 32 MiB.'); }
    chunks.push(chunk);
  }
  const dir = await mkdtemp(join(tmpdir(), 'waypoint-clip-'));
  try {
    const src = join(dir, 'input.mp4');
    const dst = join(dir, 'clip.mp4');
    await writeFile(src, Buffer.concat(chunks));
    try {
      if (automatic) {
        const selected = await highlight(src, dst, duration, controller.signal, captions ? process.env.GROQ_API_KEY : null);
        res.setHeader('x-clip-selected-start', String(selected));
      } else await run('ffmpeg', [...sourceOptions,
        '-ss',String(start),'-i',src,'-t',String(duration),'-map','0:v:0','-map','0:a:0?',
        '-map_metadata','-1','-map_chapters','-1','-c','copy','-movflags','+faststart',dst], { timeout: 30000, killSignal: 'SIGKILL' });
      const probe = await run('ffprobe', ['-v','error','-select_streams','v:0','-show_entries','stream=nb_frames','-of','csv=p=0',dst], { timeout: 5000 });
      if (!(Number(probe.stdout.trim()) > 0)) throw invalid('No frames in range.');
    } catch (error) {
      if (error.code === 'ENOENT' || error.status) throw error;
      throw invalid('Could not trim that video. Check its format and start time.');
    }
    const output = await readFile(dst);
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-disposition': 'attachment; filename="waypoint-clip.mp4"', 'content-length': output.length });
    res.end(output);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
