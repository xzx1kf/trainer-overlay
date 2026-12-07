/**
 * Parser for Zwift `.zwo` workout files (as exported by intervals.icu and
 * others) into the format-agnostic {@link Workout} model.
 */
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { HeartRateTarget, Step, Target, Workout } from './types';

export type ZwoErrorCode =
  /** Not well-formed XML. `line` and `col` point at the problem. */
  | 'invalid-xml'
  /** Well-formed XML, but not a `<workout_file>` with a `<workout>`. */
  | 'not-a-workout'
  /** A step element is missing an attribute or has an invalid value. */
  | 'invalid-attribute';

export class ZwoParseError extends Error {
  override readonly name = 'ZwoParseError';
  readonly code: ZwoErrorCode;
  readonly line: number | undefined;
  readonly col: number | undefined;

  constructor(code: ZwoErrorCode, message: string, position?: { line: number; col: number }) {
    super(message);
    this.code = code;
    this.line = position?.line;
    this.col = position?.col;
  }
}

export interface ZwoParseResult {
  workout: Workout;
  /** Things that were skipped, e.g. unsupported elements. Empty when all went well. */
  warnings: string[];
}

/**
 * Parse the text of a `.zwo` file.
 *
 * Supported steps: `SteadyState`, `Warmup`, `Cooldown`, `Ramp`, `FreeRide`,
 * and `IntervalsT` (also written `IntervalsRepeat`), which is expanded into
 * alternating on/off steps. Element and attribute names are matched
 * case-insensitively. `textevent`s are ignored. Unsupported elements are
 * skipped and listed in `warnings`.
 *
 * Heart-rate targets are an extension of ours (#47); .zwo has none, and other
 * apps ignore these attributes:
 *
 * - `SteadyState`: `HeartRate="140"` (bpm) or `HeartRateLthr="0.95"`
 *   (fraction of LTHR). Either replaces `Power`, which may still be given
 *   for other apps.
 * - `IntervalsT`: `OnHeartRate` / `OffHeartRate` (bpm) or
 *   `OnHeartRateLthr` / `OffHeartRateLthr`, replacing `OnPower` / `OffPower`
 *   the same way.
 *
 * @throws {ZwoParseError} for malformed XML, a document that isn't a
 *   workout, or a step with missing or invalid attributes.
 */
export function parseZwo(xml: string): ZwoParseResult {
  const text = xml.replace(/^\uFEFF/, '');
  validateXml(text);

  const root = elements(parser.parse(text) as unknown).find((el) => el.name === 'workout_file');
  if (!root) {
    throw new ZwoParseError('not-a-workout', 'Missing <workout_file> root element');
  }
  const workoutEl = root.children.find((el) => el.name === 'workout');
  if (!workoutEl) {
    throw new ZwoParseError('not-a-workout', 'Missing <workout> element inside <workout_file>');
  }

  const warnings: string[] = [];
  const sportType = textOf(root, 'sporttype');
  if (sportType !== undefined && sportType.toLowerCase() !== 'bike') {
    warnings.push(`sportType is "${sportType}", not "bike"`);
  }

  const steps: Step[] = [];
  workoutEl.children.forEach((el, i) => {
    const where = `<${el.rawName}> (element ${i + 1} of <workout>)`;
    const attrs = new Attributes(el.attrs, where);
    switch (el.name) {
      case 'steadystate':
        steps.push(
          withCadence({ durationSec: attrs.duration(), target: steadyTarget(attrs) }, attrs),
        );
        break;
      case 'warmup':
      case 'cooldown':
      case 'ramp':
        steps.push(
          withCadence(
            {
              durationSec: attrs.duration(),
              target: {
                kind: 'powerRamp',
                from: attrs.fraction('PowerLow'),
                to: attrs.fraction('PowerHigh'),
              },
              // Name the phases .zwo marks, so the rider sees "Warm up", not "Step 1".
              ...(el.name === 'warmup' ? { label: 'Warm up' } : {}),
              ...(el.name === 'cooldown' ? { label: 'Cool down' } : {}),
            },
            attrs,
          ),
        );
        break;
      case 'freeride':
        steps.push(withCadence({ durationSec: attrs.duration(), target: { kind: 'free' } }, attrs));
        break;
      case 'intervalst':
      case 'intervalsrepeat':
        steps.push(...expandIntervals(attrs));
        break;
      case 'textevent':
        break;
      default:
        warnings.push(`Skipped unsupported element ${where}`);
    }
  });

  const description = textOf(root, 'description');
  return {
    workout: {
      name: textOf(root, 'name') || 'Untitled workout',
      ...(description ? { description } : {}),
      steps,
    },
    warnings,
  };
}

function steadyTarget(attrs: Attributes): Target {
  const heartRate = heartRateTarget(attrs, '');
  if (heartRate) return heartRate;
  // Some generators write SteadyState with PowerLow/PowerHigh instead of Power.
  // Without either, report the standard `Power` as missing.
  if (attrs.has('Power') || !(attrs.has('PowerLow') || attrs.has('PowerHigh'))) {
    return { kind: 'power', ftpFraction: attrs.fraction('Power') };
  }
  const from = attrs.fraction('PowerLow');
  const to = attrs.fraction('PowerHigh');
  return from === to ? { kind: 'power', ftpFraction: from } : { kind: 'powerRamp', from, to };
}

function expandIntervals(attrs: Attributes): Step[] {
  const repeat = attrs.count('Repeat');
  const onSec = attrs.duration('OnDuration');
  const offSec = attrs.duration('OffDuration');
  const onTarget: Target = heartRateTarget(attrs, 'On') ?? {
    kind: 'power',
    ftpFraction: attrs.fraction('OnPower'),
  };
  const offTarget: Target = heartRateTarget(attrs, 'Off') ?? {
    kind: 'power',
    ftpFraction: attrs.fraction('OffPower'),
  };
  const onCadence = attrs.optionalNumber('Cadence');
  const offCadence = attrs.optionalNumber('CadenceResting');

  const steps: Step[] = [];
  for (let i = 1; i <= repeat; i++) {
    steps.push({
      durationSec: onSec,
      target: onTarget,
      label: `Interval ${i}/${repeat}`,
      ...(onCadence !== undefined ? { cadence: onCadence } : {}),
    });
    if (offSec > 0) {
      steps.push({
        durationSec: offSec,
        target: offTarget,
        label: `Recovery ${i}/${repeat}`,
        ...(offCadence !== undefined ? { cadence: offCadence } : {}),
      });
    }
  }
  return steps;
}

/** Lowest and highest heart-rate target, bpm. */
const TARGET_BPM = { min: 30, max: 230 } as const;
/** Highest heart-rate target as a fraction of LTHR. */
const MAX_LTHR_FRACTION = 1.5;

/**
 * Our heart-rate extension: `<prefix>HeartRate` (bpm) or
 * `<prefix>HeartRateLthr` (LTHR fraction); `undefined` when neither is there.
 */
function heartRateTarget(attrs: Attributes, prefix: string): HeartRateTarget | undefined {
  const bpmName = `${prefix}HeartRate`;
  const lthrName = `${prefix}HeartRateLthr`;
  if (attrs.has(bpmName) && attrs.has(lthrName)) {
    attrs.conflict(bpmName, lthrName);
  }
  if (attrs.has(bpmName)) {
    return { kind: 'heartRate', bpm: attrs.wholeNumber(bpmName, TARGET_BPM.min, TARGET_BPM.max) };
  }
  if (attrs.has(lthrName)) {
    const lthrFraction = attrs.fraction(lthrName);
    if (!(lthrFraction > 0 && lthrFraction <= MAX_LTHR_FRACTION)) {
      attrs.fail(lthrName, `a fraction of LTHR above 0 and up to ${MAX_LTHR_FRACTION}`);
    }
    return { kind: 'heartRate', lthrFraction };
  }
  return undefined;
}

function withCadence(step: Step, attrs: Attributes): Step {
  const cadence = attrs.optionalNumber('Cadence');
  return cadence === undefined ? step : { ...step, cadence };
}

/** Case-insensitive, validated access to one element's attributes. */
class Attributes {
  private readonly values = new Map<string, string>();

  constructor(
    raw: Record<string, string>,
    private readonly where: string,
  ) {
    for (const [key, value] of Object.entries(raw)) this.values.set(key.toLowerCase(), value);
  }

  has(name: string): boolean {
    return this.values.has(name.toLowerCase());
  }

  /** A duration in seconds: finite and >= 0. */
  duration(name = 'Duration'): number {
    return this.nonNegative(name);
  }

  /** A power as a fraction of FTP: finite and >= 0. */
  fraction(name: string): number {
    return this.nonNegative(name);
  }

  /** A whole number >= 1. */
  count(name: string): number {
    const value = this.nonNegative(name);
    if (!Number.isInteger(value) || value < 1) this.fail(name, 'a whole number of at least 1');
    return value;
  }

  /** A whole number within `min`–`max`. */
  wholeNumber(name: string, min: number, max: number): number {
    const value = this.nonNegative(name);
    if (!Number.isInteger(value) || value < min || value > max) {
      this.fail(name, `a whole number from ${min} to ${max}`);
    }
    return value;
  }

  /** Two attributes that can't both be given. */
  conflict(a: string, b: string): never {
    throw new ZwoParseError('invalid-attribute', `${this.where}: give ${a} or ${b}, not both`);
  }

  optionalNumber(name: string): number | undefined {
    return this.has(name) ? this.nonNegative(name) : undefined;
  }

  private nonNegative(name: string): number {
    const raw = this.values.get(name.toLowerCase());
    if (raw === undefined) {
      throw new ZwoParseError('invalid-attribute', `${this.where}: missing ${name} attribute`);
    }
    const value = raw.trim() === '' ? Number.NaN : Number(raw);
    if (!(Number.isFinite(value) && value >= 0)) this.fail(name, 'a number >= 0');
    return value;
  }

  fail(name: string, expected: string): never {
    throw new ZwoParseError(
      'invalid-attribute',
      `${this.where}: ${name}="${this.values.get(name.toLowerCase())}" is not ${expected}`,
    );
  }
}

// --- XML plumbing -----------------------------------------------------------

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: true,
});

/**
 * Check well-formedness with fast-xml-parser's built-in validator. It is
 * marked deprecated in favour of the separate fast-xml-validator package, but
 * that package needs Node's `Buffer` and breaks the renderer (#23).
 */
function validateXml(text: string): void {
  const result = XMLValidator.validate(text);
  if (result !== true) {
    const { line, msg } = result.err;
    // Some errors (e.g. empty input) come without a column.
    const col = (result.err.col as number | undefined) ?? 1;
    throw new ZwoParseError('invalid-xml', `Invalid XML at line ${line}, column ${col}: ${msg}`, {
      line,
      col,
    });
  }
}

interface XmlElement {
  /** Lower-cased tag name, for matching. */
  name: string;
  /** Tag name as written, for messages. */
  rawName: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

/**
 * Convert fast-xml-parser's `preserveOrder` output (an array of
 * `{ tagName: children, ':@': attrs }` and `{ '#text': string }` nodes) into
 * elements. Text nodes are folded into their parent's `text`.
 */
function elements(nodes: unknown): XmlElement[] {
  if (!Array.isArray(nodes)) return [];
  const result: XmlElement[] = [];
  for (const node of nodes as Record<string, unknown>[]) {
    const rawName = Object.keys(node).find((key) => key !== ':@' && key !== '#text');
    if (rawName === undefined || rawName.startsWith('?')) continue;
    const childNodes = node[rawName];
    result.push({
      name: rawName.toLowerCase(),
      rawName,
      attrs: (node[':@'] as Record<string, string> | undefined) ?? {},
      children: elements(childNodes),
      text: Array.isArray(childNodes)
        ? (childNodes as Record<string, unknown>[])
            .map((child) => (typeof child['#text'] === 'string' ? child['#text'] : ''))
            .join('')
        : '',
    });
  }
  return result;
}

/** Trimmed text of the first child element with this (lower-case) name. */
function textOf(parent: XmlElement, name: string): string | undefined {
  return parent.children.find((el) => el.name === name)?.text.trim();
}
