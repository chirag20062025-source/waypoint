import { randomBytes } from 'node:crypto';

export function mobileApprovals() {
  let invitation;
  let device;
  let pending;
  const token = () => randomBytes(32).toString('hex');
  const state = () => {
    if (pending && Date.now() >= pending.expires && pending.status === 'waiting') pending.status = 'expired';
    return { paired: Boolean(device), approval: pending || null };
  };
  return (action, body, bearer) => {
    state();
    if (action === 'invite') {
      invitation = { code: token(), expires: Date.now() + 120000 };
      return { code: invitation.code };
    }
    if (action === 'pair') {
      if (!invitation || Date.now() >= invitation.expires || body.code !== invitation.code) return null;
      invitation = undefined;
      pending = undefined;
      device = token();
      return { device };
    }
    if (action === 'revoke') {
      device = invitation = pending = undefined;
      return state();
    }
    if (action === 'request') {
      if (!device || pending?.status === 'waiting' || typeof body.folder !== 'string' || !body.folder.trim() || body.folder.length > 255) return null;
      pending = { id: token(), label: 'Save website files in ' + body.folder, status: 'waiting', expires: Date.now() + 90000 };
    }
    if (action === 'phone' || action === 'decide') {
      if (!device || bearer !== 'Bearer ' + device) return null;
      if (action === 'decide') {
        if (!pending || pending.id !== body.id || pending.status !== 'waiting' || !['approved','denied'].includes(body.status)) return null;
        pending.status = body.status;
      }
    }
    return state();
  };
}
