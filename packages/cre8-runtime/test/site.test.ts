import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FUNCTIONS } from '../core/expr.js';
import { compilePartial, compileTelos } from '../core/telos.js';
import { validateProgram } from '../core/validate.js';
import { readAnswers } from '../src/direction.ts';
import { inventedPictures } from '../src/generate.ts';
import { catalog, telos } from './helpers.ts';

function build(source: string): any {
  const compiled: any = compileTelos(source);
  assert.ok(compiled.ok, compiled.errors?.join('\n'));
  const checked: any = validateProgram(compiled.program, catalog);
  assert.ok(checked.ok, checked.errors?.join('\n'));
  return checked.program;
}
const errors = (source: string): string => {
  const r: any = compileTelos(source);
  assert.equal(r.ok, false);
  return r.errors.join('\n');
};

test('the example site compiles to a header, sections and a footer', () => {
  const { ui, title } = build(telos('coffee-bar'));
  assert.equal(title, 'Halfmoon Coffee');
  assert.equal(ui.component, 'telos-page');
  assert.deepEqual(ui.children.map((s: any) => s.props.place ?? s.props.tone ?? 'page'), ['head', 'lead', 'page', 'soft', 'tint', 'foot']);
});

test('length sets the space, the word the background, the string the link target', () => {
  const [a, b] = build('=== soft "Our prices"\n"One"\n===== bold\n[\n  ! "Prices" "#our prices"\n  "x"\n]').ui.children;
  assert.deepEqual(a.props, { size: 3, tone: 'soft', name: 'Our prices', anchor: 's-our_prices' });
  assert.deepEqual(b.props, { size: 5, tone: 'bold' });
  assert.match(JSON.stringify(b), /"href":"#s-our_prices"/);
});

test('a picture is described in words, or is an address with words', () => {
  const [s] = build('=== @ "a harbour at dusk"\n@@@ "nets drying"\n@ "/pictures/a.png" "The crew"').ui.children;
  assert.equal(s.props.about, 'a harbour at dusk');
  assert.deepEqual(s.children.map((c: any) => c.props), [{ size: 3, about: 'nets drying' }, { size: 1, src: '/pictures/a.png', about: 'The crew' }]);
  assert.match(errors('@@ "/pictures/a.png"'), /line 1:1: say what this picture shows/);
});

test('a logo takes a name, or a file and a name', () => {
  const [head] = build('@logo "/pictures/l.svg" "Acme"\n===\n"Hi"').ui.children;
  assert.deepEqual(head.children[0].props, { name: 'Acme', src: '/pictures/l.svg' });
});

test('tones on surfaces, gaps, and tone words still usable as names', () => {
  const { ui } = build('soft = "s"\n[tint\n  "a"\n  [dark\n    "b"\n  ]\n]\n~~\n[ soft ]');
  assert.deepEqual(ui.children.map((c: any) => [c.component, c.props?.tone ?? c.props?.size]), [['telos-surface', 'tint'], ['telos-gap', 2], ['cre8-card', undefined]]);
});

test('page mistakes are reported by line', () => {
  assert.match(errors('=== purple\n"x"'), /line 1:1: "purple" is not a background/);
  assert.match(errors('===\n! "Go" "#nowhere"'), /line 2:\d+: no section is named "nowhere"/);
  assert.match(errors('=== soft\n=== tint\n"x"'), /line 1:1: this section is empty/);
  assert.match(errors('[\n  ===\n  "x"\n]'), /line 2:3: "===" starts a section/);
});

test('a page draws while its source is still arriving', () => {
  const lines = telos('coffee-bar').split('\n');
  const drawn = lines.map((_, i) => compilePartial(lines.slice(0, i + 1).join('\n') + '\n')).filter(Boolean);
  assert.ok(drawn.length > lines.length / 4, `${drawn.length} of ${lines.length}`);
});

test('picture addresses nobody supplied are caught', () => {
  assert.deepEqual(inventedPictures('@@ "https://x.com/a" "A"\n@logo "/pictures/l.svg" "L"\np = "https://y.com/b.jpg"', 'use "/pictures/l.svg"'), ['https://x.com/a', 'https://y.com/b.jpg']);
  assert.deepEqual(inventedPictures('@@ "a cat"\n! "Docs" "https://x.com/docs"', ''), []);
});

test('mood is only for sites, and sites skip the questions about tools', () => {
  const answers = (layout: string) => [{ name: 'layout', choice: layout, confidence: 0.9 }, { name: 'lead', choice: 'figure', confidence: 0.9 }, { name: 'mood', choice: 'vivid', confidence: 0.9 }];
  assert.deepEqual(readAnswers(answers('site'))?.picks, { layout: 'site', mood: 'vivid' });
  assert.deepEqual(readAnswers(answers('board'))?.picks, { layout: 'board', lead: 'figure' });
});

test('a plain date keeps its day in every time zone', () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ['America/Los_Angeles', 'Asia/Tokyo']) {
      process.env.TZ = tz;
      assert.match(FUNCTIONS.date('2027-02-14', 'long'), /14/);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
