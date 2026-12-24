/**
 * A2UI Express, through Google's @a2ui/agent TypeScript SDK.
 *
 * Claude writes the interface as an Express block (one statement per line).
 * The SDK checks each statement against the cre8-wc A2UI v1.0 catalog and
 * compiles it into standard A2UI messages as the text streams in, so the page
 * can draw the app while Claude is still writing. Behaviour (state changes, llm
 * and http tools, derived values) goes in a JSON <tools> block after it.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  A2uiGenerator,
  CatalogConfig,
  ExpressDecompiler,
  ExpressFormatFactory,
  type A2uiRequestProcessor,
  type StreamPart,
} from '@a2ui/agent';
import { PACKAGE_DIR } from './config.js';
import { catalog as dialectCatalog } from './catalog.js';
import { applyMessages, createSurface, surfaceMessages, surfaceToProgram, SURFACE_ID, type CatalogMap, type Surface } from '../core/a2ui-v1.js';
import { validateProgram } from '../core/validate.js';

export const CATALOG_PATH = path.join(PACKAGE_DIR, 'catalog', 'cre8-wc.runtime.json');
export const catalogMap: CatalogMap = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'catalog', 'cre8-wc.runtime.map.json'), 'utf8'));
export const CATALOG_ID = catalogMap.catalogId;

const GENERATION_MESSAGES = ['createSurface', 'updateComponents', 'updateDataModel'];

let processorCache: A2uiRequestProcessor | undefined;

/** One processor for the agent's lifetime: the catalog and format never change. */
export function processor(): A2uiRequestProcessor {
  if (processorCache) return processorCache;
  const generator = new A2uiGenerator(
    [CatalogConfig.fromPath(CATALOG_PATH)],
    undefined,
    new ExpressFormatFactory({ surfaceId: SURFACE_ID, allowedMessages: GENERATION_MESSAGES })
  );
  processorCache = generator.createProcessor({ '1.0': { supportedCatalogIds: [CATALOG_ID] } } as never);
  return processorCache;
}

/** The SDK's Express rules plus every cre8 component signature. */
export function expressPromptSnippet(): string {
  return processor().promptSnippet;
}

/** The current app as Express again, for an edit request. */
export function decompileSurface(messages: unknown[]): string {
  const decompiler = new ExpressDecompiler(processor().catalogs, '1.0');
  return decompiler.decompile(messages as never, true);
}

export interface ToolsBlock {
  title?: string;
  tools?: unknown[];
  derived?: Record<string, unknown>;
  init?: unknown[];
}

/**
 * Reads one streamed response. Text outside the blocks is narration; the
 * <a2ui> block becomes A2UI messages; the <tools> block is held back and parsed
 * at the end. Hands each piece to the callbacks as soon as it is ready.
 */
export class ExpressReader {
  readonly surface: Surface = createSurface();
  readonly blockErrors: string[] = [];
  private readonly stream;
  private raw = '';
  private narrationSent = 0;

  constructor(
    private readonly on: {
      messages?: (messages: unknown[]) => void;
      narration?: (text: string) => void;
    } = {}
  ) {
    this.stream = processor().openStream({ afterRejectedBlock: 'continue' });
  }

  feed(chunk: string) {
    this.raw += chunk;
    this.handle(this.stream.feed(chunk));
  }

  close() {
    this.handle(this.stream.close());
    this.flushNarration(true);
  }

  /** Everything Claude wrote, for the conversation history. */
  get text(): string {
    return this.raw;
  }

  /** The parsed <tools> block, or an error to send back. */
  toolsBlock(): { ok: true; value: ToolsBlock } | { ok: false; error: string } {
    const m = /<tools>([\s\S]*?)<\/tools>/.exec(this.raw);
    if (!m) return { ok: false, error: 'the <tools>…</tools> JSON block is missing (write <tools>{"title": "…", "tools": []}</tools> even when the app needs no tools)' };
    const body = m[1].trim().replace(/^```(?:json)?\s*/, '').replace(/```$/, '');
    try {
      const value = JSON.parse(body);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: '<tools> must hold one JSON object' };
      return { ok: true, value };
    } catch (error) {
      return { ok: false, error: `<tools> is not valid JSON: ${(error as Error).message}` };
    }
  }

  /** The text after the blocks: Claude's one-line summary. */
  summary(): string {
    const after = this.raw.replace(/<a2ui>[\s\S]*?<\/a2ui>/g, '').replace(/<tools>[\s\S]*?<\/tools>/g, '');
    return after.trim().split('\n').filter(Boolean).at(-1)?.trim() ?? '';
  }

  private handle(parts: StreamPart[]) {
    for (const part of parts) {
      if (part.type === 'a2ui') {
        applyMessages(this.surface, part.a2ui);
        this.on.messages?.(part.a2ui);
      } else if (part.type === 'error') {
        this.blockErrors.push(String(part.error?.message ?? part.error));
      }
    }
    this.flushNarration(false);
  }

  /**
   * Narration is the raw text with both blocks cut out. The tail is held back
   * while it could still be the start of a tag.
   */
  private flushNarration(final: boolean) {
    if (!this.on.narration) return;
    let visible = this.raw.replace(/<a2ui>[\s\S]*?(<\/a2ui>|$)/g, '').replace(/<tools>[\s\S]*?(<\/tools>|$)/g, '');
    if (!final) {
      const lt = visible.lastIndexOf('<');
      if (lt !== -1 && lt > visible.length - 8) visible = visible.slice(0, lt);
    }
    if (visible.length > this.narrationSent) {
      this.on.narration(visible.slice(this.narrationSent));
      this.narrationSent = visible.length;
    }
  }
}

/**
 * Put the streamed surface and the tools block together into a program and
 * run every check: the SDK's own (already done while streaming), the
 * conversion to cre8, and validateProgram (tools, handlers, cre8's validator).
 */
export function assemble(reader: ExpressReader): { ok: true; program: Record<string, unknown>; a2ui: unknown[] } | { ok: false; errors: string[] } {
  const errors = [...reader.blockErrors];
  if (!reader.surface.created) errors.push('no A2UI Express block created the surface: write <a2ui> with surface("app") and root = …');
  const tools = reader.toolsBlock();
  if (!tools.ok) errors.push(tools.error);
  if (errors.length) return { ok: false, errors };

  const converted = surfaceToProgram(reader.surface, catalogMap);
  if (converted.errors.length) return { ok: false, errors: converted.errors };

  const spec = (tools as { value: ToolsBlock }).value;
  const program = {
    title: spec.title ?? 'Untitled app',
    state: converted.state,
    derived: spec.derived ?? {},
    tools: spec.tools ?? [],
    init: spec.init ?? [],
    ui: converted.ui,
  };
  const checked = validateProgram(program, dialectCatalog);
  if (!checked.ok) return { ok: false, errors: checked.errors };
  return { ok: true, program: checked.program as Record<string, unknown>, a2ui: surfaceMessages(reader.surface, CATALOG_ID) };
}
