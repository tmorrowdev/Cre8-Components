/** Which browsers' requests to serve: this page's own, not another website's. */

const nameOf = (host: string): string => {
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return '';
  }
};
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

export interface Caller {
  method: string;
  host?: string;
  origin?: string;
}

/**
 * Why a request is refused, or undefined to serve it.
 *
 * A page on another site can post here without being asked, and can point its own
 * name at this machine to read the answers. So the Origin of anything but a read
 * must be this address, and the Host must be a name the server goes by. On an
 * open interface with no names given, any Host is served.
 */
export function refusal({ method, host = '', origin }: Caller, listening: string, names: string[]): string | undefined {
  const name = nameOf(host);
  const local = LOOPBACK.includes(listening) || listening === '::1';
  if ((local || names.length) && ![...LOOPBACK, listening, ...names].includes(name)) {
    return 'This server does not go by that name. Add it to CRE8_RUNTIME_HOSTS to allow it.';
  }
  if (origin === undefined || method === 'GET' || method === 'HEAD') return undefined;
  if (origin.replace(/^https?:\/\//, '') !== host) return 'Requests from other websites are not allowed.';
  return undefined;
}
