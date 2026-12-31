// Requests to this server, with the access token when it wants one.

const KEY = 'cre8-runtime-token';
/** Calls refused together get one question between them. */
const TOGETHER_MS = 2000;

/**
 * A fetch that sends the token the person gave, and asks (again) when it is
 * missing or wrong. If they decline, the refusal comes back like any other answer.
 * @param {{ fetch?: typeof globalThis.fetch, ask?: () => string | null, store?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> }} [options]
 */
export function createAccess({
  fetch = (...args) => globalThis.fetch(...args),
  ask = () => globalThis.prompt('This server needs its access token'),
  store = globalThis.sessionStorage,
} = {}) {
  let declined = -Infinity;
  return async function send(url, init = {}) {
    for (;;) {
      const token = store.getItem(KEY);
      const res = await fetch(url, { ...init, headers: { ...init.headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
      if (res.status !== 401) return res;
      // Another call may have asked while this one was on its way.
      if (store.getItem(KEY) !== token) continue;
      store.removeItem(KEY);
      if (Date.now() - declined < TOGETHER_MS) return res;
      const given = ask();
      if (!given) {
        declined = Date.now();
        return res;
      }
      store.setItem(KEY, given);
    }
  };
}
