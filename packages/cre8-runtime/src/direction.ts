/**
 * Art direction: before a new app is written, a decision model picks its form
 * (layout, what leads, density) from fixed choices in about a quarter second.
 * The picks reach the build model as a few words of direction in Telos terms.
 *
 * It only ever helps: a slow, failed or unsure answer means no direction.
 */

import { DECISION_MODEL, GATEWAY_KEY, GATEWAY_URL } from './config.js';
import { failSpan, setOutput, withSpan } from './telemetry.js';

const TIMEOUT_MS = 1500;
/** Below this the choices were close, and the build model has more to go on. */
const SURE = 0.6;

const FIGURES = `(
  # "Spent"
  ### currency(spent)
)   (
  # "Left"
  ### currency(left)
)`;
const SIDES = `[
  ? amount "Amount"
  ? rate "Rate"
]   [
  # "Result"
  #### amount * rate
]`;

type Choices = Record<string, { when: string; direction: string }>;

const QUESTIONS: Record<string, { ask: string; choices: Choices }> = {
  layout: {
    ask: 'Which layout suits this best?',
    choices: {
      rows: { when: 'A list of short items to scan or tick off', direction: 'one surface, its items as * rows' },
      cards: { when: 'A handful of items that each have several details', direction: 'items as ** or *** cards, each with its own small hierarchy' },
      board: { when: 'Items sorted into groups or moving between stages', direction: 'groups side by side with ** or ***, each a surface listing its own items' },
      dashboard: { when: 'Several numbers, trends or limits to keep an eye on', direction: `two to four key figures side by side first, then a chart or meter, then the details. Figures side by side are written:
${FIGURES}` },
      workbench: { when: 'A few inputs that produce a result, such as a calculator or converter', direction: `the inputs on the left, the result on the right, written:
${SIDES}` },
      relations: { when: 'Things connected to other things, or people or goods moving from one place or step to the next', direction: 'one large &&&web or &&&flow leads, full width, with its few filters in one line above it, and key figures or a short ranked list below' },
      site: { when: 'A website, landing page, portfolio, event page or menu meant to be read and scrolled', direction: 'a page of === sections with a header, an opening, and a === foot' },
      steps: { when: 'One thing at a time, such as a quiz, wizard or flashcards', direction: 'only the current step on screen, with progress as a meter' },
    },
  },
  lead: {
    ask: 'What should catch the eye first?',
    choices: {
      figure: { when: 'One number or result', direction: 'the key figure as ####, near the top' },
      items: { when: 'The collection of items', direction: 'the items come first, the form to add one after them' },
      entry: { when: 'The place to type or choose something', direction: 'the input and its !!! action come first' },
      words: { when: 'A question, phrase or passage of text', direction: 'the text itself as ###, everything around it small' },
    },
  },
  density: {
    ask: 'How much should be on screen at once?',
    choices: {
      compact: { when: 'Many items or figures to compare quickly', direction: 'compact: short lines, details as #, side by side where they fit' },
      regular: { when: 'An ordinary amount', direction: '' },
      roomy: { when: 'Very little, calm and focused', direction: 'roomy: few things on screen, larger scale, no explanations' },
    },
  },
};

/** Only asked about pages people read; a tool keeps to one quiet surface. */
const MOOD: Record<string, { ask: string; choices: Choices }> = {
  mood: {
    ask: 'If this is a website, how should its opening feel?',
    choices: {
      calm: { when: 'Quiet, trustworthy or professional', direction: 'calm: the opening on the plain page with a picture beside the words, soft sections between plain ones' },
      vivid: { when: 'Energetic, playful or product-led', direction: 'vivid: the opening is ===== bold, with one tint section later' },
      immersive: { when: 'About a place, food, travel, an event or an atmosphere', direction: 'immersive: the opening is ===== dark with a picture filling it' },
    },
  },
};
const ALL = { ...QUESTIONS, ...MOOD };

export interface Direction {
  picks: Record<string, string>;
  text: string;
}
export type Decide = (request: string, signal?: AbortSignal) => Promise<Direction | undefined>;

type Answer = { name?: string; choice?: string; confidence?: number };

export function readAnswers(answers: Answer[]): Direction | undefined {
  const picks: Record<string, string> = {};
  const lines: string[] = [];
  const site = answers.some((a) => a.name === 'layout' && a.choice === 'site' && (a.confidence ?? 0) >= SURE);
  for (const { name = '', choice = '', confidence = 0 } of answers) {
    if (site ? Object.hasOwn(QUESTIONS, name) && name !== 'layout' : Object.hasOwn(MOOD, name)) continue;
    const pick = Object.hasOwn(ALL, name) && Object.hasOwn(ALL[name].choices, choice) ? ALL[name].choices[choice] : undefined;
    if (!pick?.direction || confidence < SURE) continue;
    picks[name] = choice;
    lines.push(`- ${name}: ${pick.direction}`);
  }
  return lines.length ? { picks, text: lines.join('\n') } : undefined;
}

export const decideDirection: Decide = (request, signal) =>
  withSpan('direct', 'TOOL', { 'tool.name': 'decisions', 'input.value': request }, async (span) => {
    try {
      const response = await fetch(`${GATEWAY_URL}/v1/decisions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${GATEWAY_KEY}` },
        body: JSON.stringify({
          model: DECISION_MODEL,
          input: `Someone asked for this small app or website: ${request}`,
          questions: Object.entries(ALL).map(([name, { ask, choices }]) => ({
            type: 'choice',
            name,
            instructions: ask,
            choices: Object.entries(choices).map(([value, { when }]) => ({ value, description: when })),
          })),
        }),
        signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]),
      });
      if (!response.ok) throw new Error(`decisions answered ${response.status}`);
      const { answers } = (await response.json()) as { answers?: Answer[] };
      setOutput(span, answers ?? []);
      return readAnswers(answers ?? []);
    } catch (error) {
      failSpan(span, error);
      return undefined;
    }
  });
