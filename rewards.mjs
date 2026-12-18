import { createHash } from 'node:crypto';

export const minute = 60_000;
export const platforms = ['YouTube', 'Instagram'];
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export function campaignUrl(value) {
  const match = /^https:\/\/contentrewards\.com\/c\/campaigns\/([^/?#]+)\/?(?:[?#].*)?$/i.exec(String(value).trim());
  if (!match || !new RegExp(`^${uuid}$`, 'i').test(match[1])) throw new Error('Enter a Content Rewards campaign link.');
  return `https://contentrewards.com/c/campaigns/${match[1].toLowerCase()}`;
}

export function clipUrl(value, platform) {
  const url = new URL(String(value).trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('Enter a public HTTPS clip link.');
  if (platform === 'YouTube') {
    const id = url.hostname === 'youtu.be' ? url.pathname.slice(1) :
      ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) ?
        (url.pathname === '/watch' ? url.searchParams.get('v') : /^\/shorts\/([^/]+)\/?$/.exec(url.pathname)?.[1]) : null;
    if (/^[\w-]{11}$/.test(id ?? '')) return `https://www.youtube.com/shorts/${id}`;
  }
  if (platform === 'Instagram' && ['www.instagram.com', 'instagram.com'].includes(url.hostname)) {
    const match = /^\/reels?\/([\w-]{1,50})\/?$/.exec(url.pathname);
    if (match) return `https://www.instagram.com/reel/${match[1]}/`;
  }
  throw new Error(`Enter a ${platform} clip link.`);
}

export function reviewGate(c, account, checks, now = Date.now()) {
  const reasons = [];
  if (c.status !== 'accepting' || !c.checkedAt || now - c.checkedAt > 24 * 60 * minute) reasons.push('Refresh campaign status before posting.');
  if (c.budgetRemaining === null || c.budgetRemaining <= 0) reasons.push('Confirm the campaign has a remaining budget.');
  if (!account.connected) reasons.push('Confirm this account appears as Connected in Content Rewards.');
  if (!c.platforms.includes(account.platform)) reasons.push('Confirm the campaign accepts this platform.');
  if (!checks.brief || !checks.source || !checks.disclosure) reasons.push('Check the brief, approved source, and disclosure.');
  if (c.preapproval !== 'no' && !checks.draftApproved) reasons.push('Verify draft approval or confirm it is unnecessary in the campaign brief.');
  if (c.audienceMin !== null && (checks.audience === null || checks.audience < c.audienceMin)) {
    reasons.push(`Record audience evidence of at least ${c.audienceMin}% ${c.audienceRegion || 'in the required region'}.`);
  }
  return reasons;
}

export function recordState(clip, next, data = {}, now = Date.now()) {
  const edges = {draft: ['published'], published: ['pending'], pending: ['approved', 'rejected'], approved: ['paid'], rejected: [], paid: []};
  if (!edges[clip.status]?.includes(next)) throw new Error('That status does not follow the current clip status.');
  if (next === 'published') {
    const url = clipUrl(data.url, clip.platform);
    const publishedAt = zonedTime(data.publishedAt);
    if (!Number.isFinite(publishedAt) || publishedAt > now) throw new Error('Enter the actual publication time, including its time zone.');
    return {...clip, status: next, url, publishedAt};
  }
  if (next === 'pending') {
    const submittedAt = zonedTime(data.submittedAt);
    if (!Number.isFinite(submittedAt) || submittedAt > now || submittedAt < clip.publishedAt || submittedAt - clip.publishedAt >= 30 * minute) {
      throw new Error('Enter a confirmed submission time less than 30 minutes after publication.');
    }
    if (!data.evidence?.trim()) throw new Error('Enter the confirmed submission reference or dashboard evidence.');
    return {...clip, status: next, submittedAt, evidence: data.evidence.trim()};
  }
  if (!data.evidence?.trim()) throw new Error('Enter the platform evidence for this status.');
  return {...clip, status: next, evidence: data.evidence.trim()};
}

function zonedTime(value) {
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value ?? '') ? Date.parse(value) : NaN;
}

export function inspectPublicCampaign(html, checkedAt = Date.now()) {
  const visible = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&(?:nbsp|#xA0);/gi, ' ').replace(/\s+/g, ' ');
  const title = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1].replace(/<[^>]+>/g, '').trim() ?? '';
  const status = /\b(Accepting clips|Paused|Ended|Out of budget)\s+Launched\b/i.exec(visible)?.[1].toLowerCase();
  const budget = /\bBudget\s*\$([\d,]+(?:\.\d+)?)\s*\/\s*\$([\d,]+(?:\.\d+)?)/i.exec(visible);
  const budgetRemaining = budget ? Math.max(0, Number(budget[2].replaceAll(',', '')) - Number(budget[1].replaceAll(',', ''))) : null;
  return {title:title.slice(0,160), status: status === 'accepting clips' ? 'accepting' : (status || 'unknown'), budgetRemaining, checkedAt};
}

export async function readPublicCampaign(url, fetchPage = fetch) {
  url = campaignUrl(url);
  const response = await fetchPage(url, {redirect: 'error', signal: AbortSignal.timeout(12_000), headers: {Accept: 'text/html'}});
  if (!response.ok) throw new Error(`Campaign page returned ${response.status}.`);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > 3_000_000) throw new Error('Campaign page exceeds the reader limit.');
    chunks.push(chunk);
  }
  return inspectPublicCampaign(Buffer.concat(chunks).toString('utf8'));
}

export function hash(value) {
  return createHash('sha256').update(value).digest();
}
