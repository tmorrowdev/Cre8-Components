// Runs one Telos source in two views, each with its own library and its own
// state. What a person does in one is repeated in the other as the same handler
// and value, and after each change the two states are compared.

const $ = (id) => document.getElementById(id);
const example = new URLSearchParams(location.search).get('example');
const source = example && /^[\w-]+$/.test(example) ? await (await fetch(`/examples/${example}.telos`)).text() : (localStorage.getItem('telos-compare') ?? (await (await fetch('/examples/maker-row.telos')).text()));
$('source').textContent = source;

const asked = new Map();
window.sharedAsk = (url, body, post) => {
  const key = JSON.stringify([url, body]);
  if (!asked.has(key)) {
    const answer = post(url, body);
    asked.set(key, answer);
    // Long enough for the other view to ask too; asking again later is a new question.
    const forget = () => setTimeout(() => asked.delete(key), 1500);
    answer.then(forget, forget);
  }
  return asked.get(key);
};

const frames = [$('left'), $('right')];
const states = new Map();

// Half a laptop screen is narrower than the phone breakpoint, so each side is laid
// out at desktop width and scaled to fit, unless the window itself is a phone's.
const DESKTOP_WIDTH = 1024;
const phone = matchMedia('(max-width: 767px)');
function fit(frame) {
  const { clientWidth, clientHeight } = frame.parentElement;
  const scale = phone.matches ? 1 : Math.min(1, clientWidth / DESKTOP_WIDTH);
  frame.style.width = `${clientWidth / scale}px`;
  frame.style.height = `${clientHeight / scale}px`;
  frame.style.transform = `scale(${scale})`;
}
const resized = new ResizeObserver(() => frames.forEach(fit));
for (const frame of frames) resized.observe(frame.parentElement);
let actions = 0;

/** New items get random ids, which differ by design. */
const comparable = (state) => JSON.stringify(state, (_, v) => (typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(v) ? 'id' : v));
let settling;
function compare() {
  clearTimeout(settling);
  settling = setTimeout(() => {
    if (states.size < 2) return;
    const [a, b] = frames.map((f) => comparable(states.get(f)));
    $('verdict').dataset.same = String(a === b);
    $('verdict').textContent = `${a === b ? 'Both hold the same state' : 'The two states differ'} after ${actions} ${actions === 1 ? 'action' : 'actions'}`;
  }, 100);
}

await Promise.all(
  frames.map(
    (frame) =>
      new Promise((resolve) => {
        frame.addEventListener(
          'load',
          () => {
            const view = frame.contentWindow;
            const other = () => frames.find((f) => f !== frame).contentWindow;
            view.addEventListener('telos-handle', ({ detail }) => {
              actions += 1;
              other().telos.repeat(detail.handler, detail.value);
            });
            view.addEventListener('telos-state', ({ detail }) => {
              states.set(frame, detail);
              compare();
            });
            view.addEventListener('telos-error', ({ detail }) => ($('what').textContent = `${frame.title}: ${detail}`));
            view.addEventListener('hashchange', () => {
              if (other().location.hash !== view.location.hash) other().location.replace(view.location.hash);
            });
            if (view.telos) resolve();
            else view.addEventListener('telos-ready', resolve, { once: true });
          },
          { once: true }
        );
        frame.src = `/view.html?library=${frame.dataset.library}`;
      })
  )
);
for (const frame of frames) {
  const errors = frame.contentWindow.telos.load(source);
  if (errors.length) $('what').textContent = errors.join(' ');
}
