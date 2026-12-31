// Offline licence check. Only the public half of the key is here.
export const FREE_FILES = 10;
const PUBLIC = {"kty":"EC","crv":"P-256","x":"8R9RPRzcfnwj6_BzPw6Zmy06HUQYVgkgWYHx5hVoWS8","y":"hrydWCLfWKh6-EsmGCGwaF5_YFa8B1gK615pLxOtPPE"};
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export async function checkLicence(code) {
  try {
    const [m, s] = code.replace(/\s+/g, '').split('.'), mail = new TextDecoder().decode(bytes(m));
    const key = await crypto.subtle.importKey('jwk', PUBLIC, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(s), new TextEncoder().encode('ips1:' + mail)) ? mail : null;
  } catch { return null; }
}
