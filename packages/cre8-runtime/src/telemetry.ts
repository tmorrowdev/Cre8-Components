/**
 * Tracing: one OpenTelemetry trace per build and per app tool call. The spans
 * here give a trace its shape (agent, turns, tools) with OpenInference kinds, which
 * Phoenix reads; the Anthropic SDK adds a span for every Messages API call.
 *
 * Off unless OTEL_EXPORTER_OTLP_ENDPOINT or OTEL_EXPORTER_OTLP_TRACES_ENDPOINT
 * is set. Spans carry full prompts and answers, so they go only where that points.
 */

import type { ClientOptions } from '@anthropic-ai/sdk';
import { context, SpanStatusCode, trace, type Attributes, type Span } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, TracerProvider, type SpanProcessor } from '@opentelemetry/sdk-trace';

const PROJECT = process.env.CRE8_RUNTIME_TRACE_PROJECT ?? 'cre8-runtime';

/** The SDK leaves prompts and answers off its spans by default; reading them is the point here. */
export const CLIENT_TRACING: ClientOptions['openTelemetry'] = { traces: { contentMode: 'content' } };

export type SpanKind = 'AGENT' | 'CHAIN' | 'TOOL';

export function tracingEndpoint(): string | undefined {
  return process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_ENDPOINT || undefined;
}

/** Register a provider. Returns a function that flushes what is still queued. */
export function startTelemetry(processor?: SpanProcessor): () => Promise<void> {
  if (!processor && !tracingEndpoint()) return async () => {};
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ 'service.name': 'cre8-runtime', 'openinference.project.name': PROJECT }),
    spanProcessors: [processor ?? new BatchSpanProcessor({ exporter: new OTLPTraceExporter(), scheduledDelayMillis: 1000 })],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
  return () => provider.shutdown();
}

/** Run fn inside a span; a throw marks the span failed and carries on up. */
export function withSpan<T>(name: string, kind: SpanKind, attributes: Attributes, fn: (span: Span) => Promise<T>): Promise<T> {
  const tracer = trace.getTracer('cre8-runtime');
  return tracer.startActiveSpan(name, { attributes: { 'openinference.span.kind': kind, ...attributes } }, async (span) => {
    try {
      return await fn(span);
    } catch (error) {
      failSpan(span, error);
      throw error;
    } finally {
      span.end();
    }
  });
}

export function failSpan(span: Span, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof Error) span.recordException(error);
  span.setStatus({ code: SpanStatusCode.ERROR, message });
}

export function setOutput(span: Span, value: unknown): void {
  if (!span.isRecording()) return;
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  span.setAttributes({ 'output.value': text, 'output.mime_type': typeof value === 'string' ? 'text/plain' : 'application/json' });
}
