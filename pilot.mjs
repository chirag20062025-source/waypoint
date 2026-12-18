export const DEMO = 'https://studio.waypoint.invalid';
export const WIDTH = 1140;
export const HEIGHT = 760;
export const workflows = {
  eligibility: {
    label: 'campaign eligibility check', path: '/rules', button: 'Campaign rules',
    brief: 'The sample creator is 19, based in India, and plans a 20-second vertical edit using the supplied assets. Determine eligibility from the published sample rules.',
    result: 'The sample creator meets the listed age, region, duration, and asset requirements. Eligibility remains conditional on including #TrailMixPartner and submitting by the demo deadline, December 20 at 18:00 UTC. Source: Campaign rules.'
  },
  clips: {
    label: 'clipping brief', path: '/assets', button: 'Clipping assets',
    brief: 'Find a suitable source moment and outline a 20-second vertical clip with the required disclosure.',
    result: 'Use the sample source “Morning ridge” at 00:14–00:34. Open with the ridge reveal, add captions, and export in 9:16. Include #TrailMixPartner. Source: Clipping assets. Draft for review.'
  }
};

export const rules = [
  'Creators must be 18 or older and based in India or Singapore.',
  'Use supplied footage and make a 15–30 second vertical clip.',
  'Include #TrailMixPartner. Demo deadline: December 20 at 18:00 UTC.'
];
export const assets = [
  'Morning ridge — 00:14–00:34, wide sunrise reveal.',
  'Boot detail — 00:42–00:52, supportive B-roll.',
  'Edit notes: open with the reveal, add captions, export 9:16, and include #TrailMixPartner.'
];

export function interpret(prompt) {
  if (/eligib|qualif|rules|requirements/i.test(prompt)) return 'eligibility';
  if (/clip|asset|footage|draft/i.test(prompt)) return 'clips';
  throw new Error('Try asking to check eligibility or prepare a clipping brief.');
}

const links = '<nav><a href="/">Overview</a><a href="/rules">Campaign rules</a><a href="/assets">Clipping assets</a><a href="/signin">Demo sign-in</a></nav>';
const details = (title, rows) => '<h1>' + title + '</h1><ul>' + rows.map(row => '<li>' + row + '</li>').join('') + '</ul>';
const overview = 'Campaign brief for a short vertical edit from supplied trail footage.';
const signIn = 'Use sample data to test manual takeover.';
const readable = {
  '/': { title: 'Morning ridge', rows: [overview] },
  '/rules': { title: 'Campaign rules', rows: rules },
  '/assets': { title: 'Clipping assets', rows: assets },
  '/signin': { title: 'Demo sign-in', rows: [signIn] }
};

export function demoPageText(url) {
  if (!url?.startsWith(DEMO + '/')) return null;
  const path = url.slice(DEMO.length);
  return Object.hasOwn(readable, path) ? readable[path] : null;
}

const documents = {
  '/': '<small>TRAIL MIX STUDIO / DEMO</small><h1>Morning ridge</h1><p>' + overview + '</p><div class="tiles"><a href="/rules"><b>Campaign rules</b><span>Check creator and submission requirements.</span></a><a href="/assets"><b>Clipping assets</b><span>Find source moments and editing notes.</span></a></div>',
  '/rules': details('Campaign rules', rules),
  '/assets': details('Clipping assets', assets),
  '/signin': '<h1>Demo sign-in</h1><p>' + signIn + '</p><label>Sample account <input autocomplete="off"></label><label>Sample passphrase <input type="password" autocomplete="off"></label><button type="button">Sign in</button>'
};

export function demoPage(path) {
  if (path === '/newtab') return '<!doctype html><html lang="en"><title>New tab · Waypoint</title><body><h1>Waypoint</h1><p>Open a website using the address bar.</p></body></html>';
  if (!Object.hasOwn(documents, path)) return null;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Trail Mix Studio</title><style>
  *{box-sizing:border-box}body{margin:0;background:#eff3eb;color:#17372d;font:19px system-ui}
  nav{display:flex;gap:27px;padding:22px 48px;background:#123b30}nav a{color:#f4f4e9;text-decoration:none;font-size:16px}nav a:hover{text-decoration:underline}
  main{margin:54px auto;max-width:860px;background:#fffdf7;padding:54px;border:1px solid #bfcfc1;border-radius:19px}
  small{letter-spacing:.15em;font-weight:bold}h1{font:68px Georgia;margin:15px 0 18px}p{line-height:1.6}li{margin-bottom:16px} .tiles{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:36px}
  .tiles a{display:grid;gap:10px;text-decoration:none;color:#214939;background:#e9f0e7;padding:22px;border:1px solid #cedbd1;border-radius:10px}.tiles a:hover{background:#d7e9d8}
  label{display:block;margin:18px 0}input,button{padding:8px;font:inherit}
  </style>${links}<main>${documents[path]}</main></html>`;
}
