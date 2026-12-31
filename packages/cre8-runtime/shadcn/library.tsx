/**
 * Telos drawn with shadcn/ui. Each role core/telos.js emits has one entry in
 * ROLES that draws it with the components in ./components/ui, which are
 * shadcn's own source. React does the diffing, so this library brings its own
 * renderer; the language, actions, state and undo stay in core/.
 */

import { Component, Fragment, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { CalendarIcon, CheckIcon, ChevronRightIcon, CircleAlertIcon, CircleCheckIcon, InfoIcon, LightbulbIcon, LinkIcon, Loader2Icon, StarIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { cn } from 'cn';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card';
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from '@/components/ui/carousel';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';
import { Spinner } from '@/components/ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { PortalProvider } from '@/portal';
import './theme.css';

export type Spec = string | { component: string; props?: Record<string, any>; children?: Spec[]; slots?: Record<string, Spec[]>; events?: Record<string, any> };
type Element = Exclude<Spec, string>;
type Send = (handler: string, value?: unknown) => void;
/** What the page lends this library: helpers that draw text safely (public/site.js). */
interface Parts {
  diffWords: (before: string, after: string) => Array<[string, string]>;
  prose: (text: string) => Node[];
}
interface Ctx {
  send: Send;
  parts: Parts;
}
interface Role {
  p: Record<string, any>;
  node: Element;
  ctx: Ctx;
  kids: ReactNode;
  fire: (event: string, value?: unknown) => void;
}

const fire = (node: Element, send: Send) => (event: string, value?: unknown) => {
  const bound = node.events?.[event];
  const handler = typeof bound === 'string' ? bound : bound?.handler;
  if (handler) send(handler, value);
};

const draw = (specs: Spec[] | undefined, ctx: Ctx): ReactNode => specs?.map((spec, i) => (typeof spec === 'string' ? <Fragment key={i}>{spec}</Fragment> : <Draw key={`${i} ${spec.component}`} spec={spec} ctx={ctx} />));

function Draw({ spec, ctx }: { spec: Element; ctx: Ctx }) {
  const Known = ROLES[spec.component];
  if (!Known) throw new Error(`the shadcn library has no "${spec.component}"`);
  return <Known p={spec.props ?? {}} node={spec} ctx={ctx} kids={draw(spec.children, ctx)} fire={fire(spec, ctx.send)} />;
}

// ── shared bits ────────────────────────────────────────────────────────────

const STACK = 'flex min-w-0 flex-col gap-4';
const HEADINGS: Record<string, string> = {
  'display-default': 'text-4xl font-semibold tracking-tight text-balance md:text-6xl',
  'display-small': 'text-4xl font-semibold tracking-tight tabular-nums md:text-5xl',
  'headline-large': 'text-3xl font-semibold tracking-tight',
  'headline-default': 'text-2xl font-semibold tracking-tight',
  'title-large': 'text-lg font-semibold',
  'title-default': 'text-base font-medium',
  'label-default': 'text-sm font-medium',
};
/** shadcn has one alarming colour; the others say what they are with an icon. */
const STATUS: Record<string, { variant: 'secondary' | 'destructive' | 'outline'; Icon: typeof InfoIcon }> = {
  success: { variant: 'secondary', Icon: CircleCheckIcon },
  warning: { variant: 'outline', Icon: TriangleAlertIcon },
  error: { variant: 'destructive', Icon: CircleAlertIcon },
  info: { variant: 'secondary', Icon: InfoIcon },
};
const statusOf = (name: unknown) => STATUS[String(name)] ?? STATUS.info;

/** Backgrounds by role. The strong ones are shadcn's dark theme, so everything on them follows. */
const TONES: Record<string, string> = {
  soft: 'bg-muted text-foreground',
  tint: 'bg-[color-mix(in_oklab,var(--primary)_8%,var(--background))] text-foreground',
  bold: 'dark bg-secondary text-foreground',
  dark: 'dark bg-background text-foreground',
};

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const readDay = (text: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(text ?? ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
};
const optionsOf = (items: any[] = []) => items.map((o) => ({ value: String(o?.value ?? o), label: String(o?.label ?? o?.value ?? o) }));

const Picture = ({ about, src, size, className }: { about?: string; src?: string; size?: number; className?: string }) => {
  const Tag = 'telos-picture' as any;
  return <Tag about={about} src={src} size={size} class={className} />;
};

/** The shared D3 drawing, in this library's colours. */
const LINKS_LOOK = { '--links-ink': 'var(--foreground)', '--links-line': 'var(--muted-foreground)', '--links-ground': 'var(--card)', '--links-edge': 'var(--border)', '--links-round': 'calc(var(--radius) - 2px)', '--links-1': 'var(--chart-3)', '--links-2': 'var(--chart-1)', '--links-3': 'var(--chart-5)', '--links-4': 'var(--chart-2)', '--links-5': 'var(--chart-4)', '--links-6': 'var(--muted-foreground)' };
const Links = ({ p }: Role) => {
  const Tag = 'telos-links' as any;
  return <Tag {...p} style={LINKS_LOOK} />;
};

// ── cre8 roles ─────────────────────────────────────────────────────────────

const isAct = (n: Spec) => typeof n !== 'string' && /button/.test(n.component);
const COLUMNS: Record<string, string> = { '2up': 'sm:grid-cols-2', '3up': 'sm:grid-cols-2 lg:grid-cols-3', '4up': 'grid-cols-2 lg:grid-cols-4' };

function Grid({ p, node, kids }: Role) {
  const cells = (node.children ?? []) as Element[];
  // An action beside something else takes only its own width, and lines up with the control.
  if (cells.some((c) => c.children?.length && c.children.every(isAct))) return <div className="flex flex-wrap items-end gap-2">{kids}</div>;
  const columns = COLUMNS[Object.keys(COLUMNS).find((k) => String(p.variant ?? '').startsWith(k)) ?? ''] ?? (cells.length > 1 ? 'grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))]' : '');
  return <div className={cn('grid', p.gap === 'lg' ? 'gap-6 md:gap-8' : 'gap-3', columns)}>{kids}</div>;
}

/** A line that is one thing: a thumbnail with its words, or words with their fine print. */
const Together = ({ p, kids }: Role) => <div className={p.by === 'words' ? 'flex flex-wrap items-baseline gap-x-2 gap-y-1 *:flex-none!' : 'flex items-center gap-3 *:first:flex-none!'}>{kids}</div>;

function GridItem({ node, kids }: Role) {
  const act = node.children?.length && node.children.every(isAct);
  const surface = node.children?.length === 1 && typeof node.children[0] !== 'string' && /card|surface/.test(node.children[0].component);
  return <div className={cn(STACK, 'justify-center', act ? 'flex-none' : 'flex-1 basis-32', surface && '*:h-full')}>{kids}</div>;
}

function Surface({ p, node, ctx }: Role) {
  const { header = [], default: body = [], footer = [] } = node.slots ?? {};
  return (
    <Card className={cn('gap-4', p.className)}>
      {header.length > 0 && <CardHeader>{draw(header, ctx)}</CardHeader>}
      {body.length > 0 && <CardContent className={STACK}>{draw(body, ctx)}</CardContent>}
      {footer.length > 0 && <CardFooter className="mt-auto">{draw(footer, ctx)}</CardFooter>}
    </Card>
  );
}

function Act({ p, node, fire }: Role) {
  const danger = node.component === 'cre8-danger-button';
  const variant = danger ? 'destructive' : p.variant === 'primary' ? 'default' : p.variant === 'tertiary' ? 'ghost' : 'outline';
  if (p.href)
    return (
      <Button asChild variant={variant} className="w-fit">
        <a href={p.href} target={p.target} rel={p.target ? 'noopener noreferrer' : undefined}>
          {p.text}
        </a>
      </Button>
    );
  return (
    <Button variant={variant} className="w-fit" size={p.size === 'sm' && p.variant !== 'primary' ? 'sm' : 'default'} disabled={Boolean(p.loading)} aria-busy={p.loading ? true : undefined} onClick={() => fire('click')}>
      {p.loading && <Spinner data-icon="inline-start" />}
      {p.text}
    </Button>
  );
}

function TextField({ p, fire }: Role) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{p.label}</FieldLabel>
      <Input id={id} type={p.type ?? 'text'} value={p.value ?? ''} placeholder={p.placeholder} onChange={(e) => fire('input', e.target.value)} />
    </Field>
  );
}

function DateField({ p, fire }: Role) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const day = readDay(p.value);
  return (
    <Field>
      <FieldLabel id={`${id}-label`} htmlFor={id}>
        {p.label}
      </FieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} aria-labelledby={`${id}-label ${id}`} variant="outline" className="justify-start font-normal">
            <CalendarIcon />
            {day ? day.toLocaleDateString(undefined, { dateStyle: 'medium' }) : <span className="text-muted-foreground">Pick a date</span>}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar
            mode="single"
            selected={day}
            defaultMonth={day}
            onSelect={(next: Date | undefined) => {
              if (next) fire('input', isoDay(next));
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </Field>
  );
}

/** Radix keeps the empty value for "nothing chosen", so an empty option gets a stand-in. */
const NONE = '\u0000';
function Menu({ p, fire }: Role) {
  const id = useId();
  const options = optionsOf(p.items);
  const value = String(p.value ?? '');
  return (
    <Field>
      <FieldLabel htmlFor={id}>{p.label}</FieldLabel>
      <Select value={options.some((o) => o.value === value) ? value || NONE : ''} onValueChange={(v: string) => v && fire('change', v === NONE ? '' : v)}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Choose one" />
        </SelectTrigger>
        <SelectContent position="popper">
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value || NONE}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function Tick({ p, fire }: Role) {
  const id = useId();
  return (
    <Field orientation="horizontal">
      <Checkbox id={id} checked={Boolean(p.checked)} onCheckedChange={(on: boolean | 'indeterminate') => fire('change', on === true)} />
      <FieldLabel htmlFor={id} className="font-normal">
        {p.label}
      </FieldLabel>
    </Field>
  );
}

function Radios({ p, node, ctx }: Role) {
  const id = useId();
  const items = (node.children ?? []).filter((c): c is Element => typeof c !== 'string');
  const key = (i: number) => `${id}-${i}`;
  const at = items.findIndex((c) => c.props?.checked);
  return (
    <FieldSet>
      <FieldLegend variant="label">{p.label}</FieldLegend>
      <RadioGroup value={at < 0 ? '' : String(at)} onValueChange={(i: string) => fire(items[Number(i)], ctx.send)('click', items[Number(i)].props?.value)}>
        {items.map((c, i) => (
          <Field key={i} orientation="horizontal">
            <RadioGroupItem id={key(i)} value={String(i)} />
            <FieldLabel htmlFor={key(i)} className="font-normal">
              {c.props?.label}
            </FieldLabel>
          </Field>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}

const SERIES_COLORS = ['--primary', '--chart-2', '--chart-4', '--chart-1', '--chart-3'];
const SERIES_DASHES = [undefined, '6 4', '2 3', '10 4 2 4'];
/** The theme's greys run out and sit close together, so lines differ in dash as well. */
export const seriesLook = (n: number) => ({ color: `var(${SERIES_COLORS[n % SERIES_COLORS.length]})`, dash: SERIES_DASHES[n % SERIES_DASHES.length] });

function Chart({ p }: Role) {
  const { labels = [], datasets = [] } = p.data ?? {};
  const rows = labels.map((label: unknown, i: number) => ({ label: String(label), ...Object.fromEntries(datasets.map((d: any, n: number) => [`s${n}`, Number(d.data?.[i] ?? 0)])) }));
  const config = Object.fromEntries(datasets.map((d: any, n: number) => [`s${n}`, { label: d.label, color: seriesLook(n).color }]));
  const whole = p.options?.scales?.y?.ticks?.precision === 0;
  const most = Math.max(...datasets.flatMap((d: any) => (d.data ?? []).map((n: unknown) => Math.abs(Number(n)) || 0)));
  const axes = [
    <CartesianGrid key="grid" vertical={false} />,
    <XAxis key="x" dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />,
    <YAxis key="y" allowDecimals={!whole} tickCount={whole ? Math.min(5, most + 1) : 5} tickLine={false} axisLine={false} width="auto" />,
    <ChartTooltip key="tip" content={<ChartTooltipContent />} />,
    ...(datasets.length > 1 ? [<ChartLegend key="legend" content={<ChartLegendContent />} />] : []),
  ];
  return (
    <ChartContainer config={config} className="aspect-auto w-full" style={{ height: p.height ?? 260 }}>
      {p.type === 'bar' ? (
        <BarChart data={rows} accessibilityLayer>
          {axes}
          {datasets.map((_: unknown, n: number) => (
            <Bar key={n} dataKey={`s${n}`} fill={`var(--color-s${n})`} radius={4} />
          ))}
        </BarChart>
      ) : (
        <LineChart data={rows} accessibilityLayer>
          {axes}
          {datasets.map((_: unknown, n: number) => (
            <Line key={n} dataKey={`s${n}`} stroke={`var(--color-s${n})`} strokeWidth={2} strokeDasharray={seriesLook(n).dash} dot={rows.length < 13} type="monotone" />
          ))}
        </LineChart>
      )}
    </ChartContainer>
  );
}

function DataTable({ p }: Role) {
  const columns: Array<{ key: string; label: string }> = p.columns ?? [];
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {columns.map((c) => (
            <TableHead key={c.key}>{c.label}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {(p.rows ?? []).map((row: any, i: number) => (
          <TableRow key={i}>
            {columns.map((c) => (
              <TableCell key={c.key}>{String(row[c.key] ?? '')}</TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// ── pages ──────────────────────────────────────────────────────────────────

const SPACE: Record<number, string> = { 3: 'py-8', 4: 'py-16', 5: 'py-24 md:py-32' };

function Section({ p, kids }: Role) {
  const backed = Boolean(p.about || p.src);
  const Tag = p.place === 'head' ? 'header' : p.place === 'foot' ? 'footer' : 'section';
  const layout = {
    head: 'flex flex-wrap items-center gap-2 border-b py-3 [&>:first-child]:mr-auto',
    lead: 'flex flex-col items-center gap-6 text-center [&_[data-actions]]:justify-center',
    foot: 'flex flex-col gap-6 border-t py-10',
  }[p.place as string];
  return (
    <Tag
      id={p.anchor}
      aria-label={p.name}
      // Quiet grey is unreadable over a photo.
      style={backed ? ({ '--muted-foreground': 'var(--foreground)' } as CSSProperties) : undefined}
      className={cn('relative isolate scroll-mt-4 px-[max(1.5rem,(100%-68rem)/2)]', p.place === 'head' ? '' : SPACE[p.size ?? 3], layout ?? 'flex flex-col gap-6', backed ? TONES.dark : (TONES[p.tone] ?? (p.place === 'foot' ? TONES.soft : 'bg-background')))}
    >
      {backed && (
        <div aria-hidden="true" className="absolute inset-0 -z-10 overflow-hidden after:absolute after:inset-0 after:bg-background/75">
          <Picture about={p.about} src={p.src} className="aspect-auto! h-full! w-full! rounded-none!" />
        </div>
      )}
      {kids}
    </Tag>
  );
}

function Logo({ p }: Role) {
  if (p.src) return <img src={p.src} alt={p.name ?? ''} className="h-10 max-w-48 object-contain" />;
  const name = String(p.name ?? '').trim();
  return (
    <span className="flex items-center gap-2 font-semibold">
      <span aria-hidden="true" className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground">
        {[...name][0]?.toUpperCase()}
      </span>
      {name}
    </span>
  );
}

// ── trust, time and talk ───────────────────────────────────────────────────

function Fold({ p, kids }: Role) {
  return (
    <Collapsible className="group/fold">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-2">
          <ChevronRightIcon className="transition-transform group-data-[state=open]/fold:rotate-90" />
          {p.label ?? 'More'}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className={cn(STACK, 'gap-3 pt-2 pl-4 data-[state=closed]:hidden')}>{kids}</CollapsibleContent>
    </Collapsible>
  );
}

function Window({ p, kids }: Role) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="w-fit">
          {p.label ?? 'Open'}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{p.label ?? 'Details'}</DialogTitle>
        </DialogHeader>
        <div className={STACK}>{kids}</div>
      </DialogContent>
    </Dialog>
  );
}

const STAGES = {
  done: { Icon: CheckIcon, name: 'Done', look: 'bg-primary text-primary-foreground' },
  now: { Icon: Loader2Icon, name: 'In progress', look: 'bg-background ring-1 ring-primary [&_svg]:animate-spin motion-reduce:[&_svg]:animate-none' },
  failed: { Icon: XIcon, name: 'Failed', look: 'bg-destructive/10 text-destructive' },
  waiting: { Icon: null, name: 'Waiting', look: 'bg-background ring-1 ring-border' },
};
function Step({ p, kids }: Role) {
  const { Icon, name, look } = STAGES[p.stage as keyof typeof STAGES] ?? STAGES.waiting;
  return (
    <li aria-current={p.stage === 'now' ? 'step' : undefined} className="group/step relative flex gap-3 pb-5 last:pb-0">
      <span className="absolute top-6 bottom-0 left-2.5 w-px bg-border group-last/step:hidden" />
      <span className={cn('grid size-5 shrink-0 place-items-center rounded-full [&_svg]:size-3', look)}>
        {Icon && <Icon />}
        <span className="sr-only">{name}</span>
      </span>
      <div className={cn(STACK, 'flex-1 gap-2')}>{kids}</div>
    </li>
  );
}

function Talk({ node, kids }: Role) {
  const box = useRef<HTMLDivElement>(null);
  const turns = node.children?.length;
  useEffect(() => {
    box.current?.scrollTo?.({ top: box.current.scrollHeight });
  }, [turns]);
  return (
    <div ref={box} role="log" tabIndex={0} className="flex max-h-104 flex-col gap-3 overflow-y-auto">
      {kids}
    </div>
  );
}

function Source({ p }: Role) {
  let host = '';
  try {
    const url = new URL(p.url);
    if (url.protocol === 'https:') host = url.hostname.replace(/^www\./, '');
  } catch {}
  const words = (
    <>
      <LinkIcon data-icon="inline-start" />
      {p.title || host}
      {host && p.title ? <span className="text-muted-foreground">{host}</span> : null}
    </>
  );
  if (!host) return <Badge variant="outline">{words}</Badge>;
  return (
    <Badge asChild variant="outline">
      <a href={p.url} target="_blank" rel="noopener noreferrer">
        {words}
      </a>
    </Badge>
  );
}

function Prose({ p, ctx }: Role) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.replaceChildren(...ctx.parts.prose(String(p.text ?? ''))), [p.text, ctx.parts]);
  return (
    <div
      ref={box}
      className="grid max-w-[65ch] gap-2 text-sm leading-relaxed wrap-anywhere [&_.title]:font-semibold [&_a]:underline [&_a]:underline-offset-4 [&_code]:font-mono [&_code]:text-[0.9em] [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:font-mono [&_strong]:font-semibold [&_ul]:list-disc [&_ul]:pl-5"
    />
  );
}

function Writing({ p, fire }: Role) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{p.label}</FieldLabel>
      <Textarea id={id} className="min-h-24" value={p.value ?? ''} placeholder={p.placeholder} onChange={(e) => fire('input', e.target.value)} />
    </Field>
  );
}

function Range({ p, fire }: Role) {
  return (
    <Field>
      <div className="flex justify-between text-sm font-medium">
        <span>{p.label}</span>
        <output className="tabular-nums">{p.value}</output>
      </div>
      <Slider aria-label={p.label} className="py-1.5 **:data-[slot=slider-track]:bg-input" value={[Number(p.value) || 0]} min={p.min} max={p.max} step={p.step ?? 1} onValueChange={([n]: number[]) => fire('input', n)} />
    </Field>
  );
}

function Rating({ p, fire }: Role) {
  const max = Math.min(Number(p.max) || 5, 10);
  return (
    <FieldSet>
      <FieldLegend variant="label">{p.label}</FieldLegend>
      <ToggleGroup type="single" spacing={0} value={String(p.value ?? '')} onValueChange={(v: string) => v && fire('change', Number(v))} aria-label={p.label}>
        {Array.from({ length: max }, (_, i) => (
          <ToggleGroupItem key={i} value={String(i + 1)} aria-label={`${i + 1} of ${max}`} className="bg-transparent!">
            <StarIcon className={i < Number(p.value) ? 'fill-current' : 'text-muted-foreground'} />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FieldSet>
  );
}

function Choices({ p, fire }: Role) {
  return (
    <FieldSet>
      <FieldLegend variant="label">{p.label}</FieldLegend>
      <ToggleGroup type="multiple" variant="outline" className="flex-wrap" value={(p.value ?? []).map(String)} onValueChange={(list: string[]) => fire('change', list)} aria-label={p.label}>
        {optionsOf(p.items).map((o) => (
          <ToggleGroupItem key={o.value} value={o.value}>
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FieldSet>
  );
}

function Views({ p, fire }: Role) {
  return (
    <Tabs value={String(p.value ?? '')} onValueChange={(v: string) => fire('change', v)}>
      <TabsList aria-label={p.label} className="h-auto! max-w-full flex-wrap justify-start">
        {optionsOf(p.items).map((o) => (
          <TabsTrigger key={o.value} value={o.value} className="h-7 flex-none px-3">
            {o.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

const Badged = ({ p }: Role) => {
  const { variant, Icon } = statusOf(p.status);
  return (
    <Badge variant={variant}>
      <Icon data-icon="inline-start" />
      {p.text}
    </Badge>
  );
};
const Note = ({ p, kids }: Role) => {
  const { variant, Icon } = statusOf(p.status);
  return (
    <Alert variant={variant === 'destructive' ? 'destructive' : 'default'}>
      <Icon />
      <AlertDescription>{kids}</AlertDescription>
    </Alert>
  );
};
const Heading = ({ p, kids }: Role) => {
  const Tag = (p.tagVariant ?? 'h2') as 'h2';
  return <Tag className={HEADINGS[p.type] ?? HEADINGS['title-default']}>{kids}</Tag>;
};
const Meter = ({ p }: Role) => <Progress aria-label={p.label} value={p.max ? Math.max(0, Math.min(100, (Number(p.value) / Number(p.max)) * 100)) : 0} className="h-2" />;
const Toned = ({ p, node, ctx }: Role) => draw((node.children ?? []).map((c) => (typeof c === 'string' ? c : { ...c, props: { ...c.props, className: TONES[p.tone] } })), ctx);
const Diff = ({ p, ctx }: Role) => (
  <p className="text-sm whitespace-pre-wrap">
    {ctx.parts.diffWords(String(p.before ?? ''), String(p.after ?? '')).map(([kind, text], i) => (kind === 'ins' ? <ins key={i} className="bg-muted font-medium underline">{text}</ins> : kind === 'del' ? <del key={i} className="bg-destructive/10 text-destructive">{text}</del> : <Fragment key={i}>{text}</Fragment>))}
  </p>
);

export const ROLES: Record<string, (role: Role) => ReactNode> = {
  'cre8-layout-container': ({ kids }) => <div className={STACK}>{kids}</div>,
  'cre8-grid': Grid,
  'cre8-grid-item': GridItem,
  'cre8-card': Surface,
  'cre8-heading': Heading,
  'cre8-text-passage': ({ p, kids }) => <p className={p.size === 'small' ? 'text-sm text-muted-foreground' : p.size === 'large' ? 'max-w-[60ch] text-lg text-muted-foreground' : 'max-w-[65ch] text-sm leading-relaxed'}>{kids}</p>,
  'cre8-badge': Badged,
  'cre8-inline-alert': Note,
  'cre8-divider': () => <Separator />,
  'cre8-button': Act,
  'cre8-danger-button': Act,
  'cre8-button-group': ({ kids }) => (
    <div data-actions="" className="flex flex-wrap gap-2">
      {kids}
    </div>
  ),
  'cre8-field': TextField,
  'cre8-date-picker': DateField,
  'cre8-select': Menu,
  'cre8-checkbox-field': ({ p, kids }) => (
    <FieldSet className="gap-3">
      {p.label && <FieldLegend variant="label">{p.label}</FieldLegend>}
      {kids}
    </FieldSet>
  ),
  'cre8-checkbox-field-item': Tick,
  'cre8-radio-field': Radios,
  'cre8-radio-field-item': () => null,
  'cre8-progress-meter': Meter,
  'cre8-list': ({ kids }) => <ul className="ml-5 flex list-disc! flex-col gap-1.5 text-sm">{kids}</ul>,
  'cre8-list-item': ({ kids }) => <li>{kids}</li>,
  'cre8-table': DataTable,
  'cre8-chart': Chart,
  'telos-page': ({ kids }) => <div>{kids}</div>,
  'telos-section': Section,
  'telos-surface': Toned,
  'telos-picture': ({ p }) => <Picture {...p} />,
  'telos-logo': Logo,
  'telos-gap': ({ p }) => <div className={['h-2', 'h-2', 'h-6', 'h-16'][p.size ?? 1]} />,
  'telos-line': Together,
  'telos-empty': ({ p }) => (
    <div style={{ minHeight: p.height }} className="grid place-items-center rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
      {p.text}
    </div>
  ),
  'telos-links': Links,
  'telos-fold': Fold,
  'telos-dialog': Window,
  'telos-steps': ({ kids }) => <ol className="flex flex-col">{kids}</ol>,
  'telos-step': Step,
  'telos-slides': ({ p, kids }) => (
    <Carousel aria-label={p.label ?? 'Browse sideways'} className="flex flex-col gap-3">
      <CarouselContent>{kids}</CarouselContent>
      <div className="flex gap-2">
        <CarouselPrevious className="static translate-none" />
        <CarouselNext className="static translate-none" />
      </div>
    </Carousel>
  ),
  'telos-slide': ({ kids }) => <CarouselItem className="basis-4/5 p-px pl-4 sm:basis-1/2 *:h-full">{kids}</CarouselItem>,
  'telos-talk': Talk,
  'telos-said': ({ p, kids }) => (
    <Bubble align={p.mine ? 'end' : 'start'} variant={p.mine ? 'default' : 'muted'}>
      <span className="sr-only">{p.who}</span>
      <BubbleContent>{kids}</BubbleContent>
    </Bubble>
  ),
  'telos-why': ({ p }) => (
    <p className="flex gap-2 text-sm text-muted-foreground">
      <LightbulbIcon className="mt-0.5 size-4 shrink-0" />
      <span className="sr-only">Why: </span>
      {p.text}
    </p>
  ),
  'telos-source': Source,
  'telos-diff': Diff,
  'telos-code': ({ p }) => (
    <pre tabIndex={0} className="overflow-auto rounded-lg bg-muted p-3 font-mono text-sm">
      {p.text}
    </pre>
  ),
  'telos-prose': Prose,
  'telos-writing': Writing,
  'telos-range': Range,
  'telos-rating': Rating,
  'telos-choices': Choices,
  'telos-views': Views,
  'telos-toast': ({ p }) => (
    <div role="status" className="sticky bottom-4 z-50 mx-auto flex w-fit items-center gap-2 rounded-lg border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-lg">
      <CircleCheckIcon className="size-4" />
      {p.text}
    </div>
  ),
};

// ── the renderer ───────────────────────────────────────────────────────────

/** A frame that cannot be drawn is reported, and the next one gets a fresh try. */
class Guard extends Component<{ frame: number; children: ReactNode }, { frame: number; failed: boolean }> {
  state = { frame: 0, failed: false };
  static getDerivedStateFromProps({ frame }: { frame: number }, state: { frame: number }) {
    return frame === state.frame ? null : { frame, failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function shadcnLibrary(parts: Parts) {
  return {
    name: 'shadcn/ui',
    render(root: HTMLElement, send: Send, onError: (message: string) => void) {
      const host = document.createElement('div');
      host.className = 'shadcn-root';
      root.append(host);
      const ctx = { send, parts };
      const report = (error: unknown) => onError(error instanceof Error ? error.message : String(error));
      const react = createRoot(host, { onUncaughtError: report, onCaughtError: report });
      let frame = 0;
      return {
        draw(spec: Spec) {
          host.toggleAttribute('data-page', typeof spec !== 'string' && spec.component === 'telos-page');
          react.render(
            <PortalProvider value={host}>
              <Guard frame={++frame}>{draw([spec], ctx)}</Guard>
            </PortalProvider>
          );
        },
        close() {
          react.unmount();
          host.remove();
        },
      };
    },
  };
}
