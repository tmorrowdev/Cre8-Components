// @ts-check
/**
 * The public, key-free JSON APIs an http tool may call. The server's proxy
 * enforces this list; the validator only uses it to tell the model early.
 * Adding a host is a deliberate code change, never something a program can ask for.
 */
export const HTTP_HOSTS = Object.freeze({
  'api.open-meteo.com': 'Weather forecasts: /v1/forecast?latitude=..&longitude=..&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto',
  'geocoding-api.open-meteo.com': 'Place name to coordinates: /v1/search?name=..&count=1',
  'api.frankfurter.dev': 'Currency exchange rates: /v1/latest?base=USD&symbols=EUR,GBP',
  'en.wikipedia.org': 'Article summaries: /api/rest_v1/page/summary/{title}',
  'restcountries.com': 'Country facts: /v3.1/name/{name}',
  'openlibrary.org': 'Book search: /search.json?q=..&limit=5',
  'api.dictionaryapi.dev': 'Word definitions: /api/v2/entries/en/{word}',
  'hacker-news.firebaseio.com': 'Hacker News: /v0/topstories.json, /v0/item/{id}.json',
});

/** Rows kept by this site (src/data.ts), read the same way. */
export const DATA_ADDRESS = /^\/data\/([a-z0-9-]+)\.json$/;

/** @param {string} url */
export function httpHostAllowed(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && Object.prototype.hasOwnProperty.call(HTTP_HOSTS, u.hostname) && !u.username && !u.password && !u.port;
  } catch {
    return false;
  }
}
