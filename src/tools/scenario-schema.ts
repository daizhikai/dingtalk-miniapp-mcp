import { isDiagnosticKeyword } from '../utils/diagnostic.js';
import { z } from 'zod';
import { deviceSchema, resolveDevice } from '../core/device.js';
import { aliases, methods, forwards, mockOutcomes } from '../core/dd-runtime.js';
import { failures } from '../core/network-store.js';
import { interactionObject, validTarget } from './interact.js';
import { waitSchema } from './wait.js';

const timeout = z.number().int().min(100).max(60000);
const string = z.string().trim().min(1).max(2048);
const route = string
  .regex(/^\/?[\w.-]+(?:\/[\w.-]+)*$/)
  .refine((v) => !v.split('/').some((x) => x === '.' || x === '..'));
const method = string.transform((v) => (Object.hasOwn(aliases, v) ? aliases[v] : v));
const api = method.refine((v) => methods.includes(v));
const outcome = z.enum(['success', 'failure', 'denied', 'cancel']);
const count = z.number().int().min(0).max(100000).optional();
const common = { timeoutMs: timeout.optional(), continueOnFailure: z.boolean().optional() };
const condition = waitSchema
  .innerType()
  .extend({ route: route.optional(), selector: string.optional(), text: string.optional() })
  .strict()
  .refine((v) => !v.hidden || !!(v.route || v.text || v.selector));
const wait = condition.optional();
const step = z
  .discriminatedUnion('type', [
    z
      .object({
        type: z.literal('interact'),
        ...common,
        args: interactionObject
          .extend({ wait })
          .strict()
          .refine((o) => validTarget(o) && (o.action !== 'input' || o.value !== undefined)),
      })
      .strict(),
    z
      .object({ type: z.literal('navigate'), ...common, page: route, pageQuery: string.optional(), wait })
      .strict(),
    z.object({ type: z.enum(['back', 'reload']), ...common, wait }).strict(),
    z.object({ type: z.literal('wait'), ...common, wait: condition }).strict(),
    z.object({ type: z.literal('device'), ...common, device: deviceSchema, wait }).strict(),
    z.object({ type: z.enum(['snapshot', 'screenshot']), ...common }).strict(),
    z
      .object({
        type: z.literal('network'),
        ...common,
        profile: z.enum(['offline', 'weak', 'normal']),
        latencyMs: z.number().int().min(100).max(10000).optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal('mock'),
        ...common,
        api: api.optional(),
        outcome: outcome.optional(),
        strict: z.boolean().optional(),
        result: z.record(z.unknown()).optional(),
        error: z.record(z.unknown()).optional(),
        storage: z.record(z.unknown()).optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal('assert'),
        ...common,
        expect: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('route'), route, hidden: z.boolean().optional() }).strict(),
          z.object({ kind: z.literal('text'), text: string, hidden: z.boolean().optional() }).strict(),
          z
            .object({
              kind: z.literal('element'),
              selector: string,
              parent: string.optional(),
              attributes: z.record(z.string()).optional(),
              hidden: z.boolean().optional(),
              count,
              value: z.string().max(4096).optional(),
            })
            .strict(),
          z
            .object({
              kind: z.literal('network'),
              path: string.optional(),
              method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS', 'PATCH']).optional(),
              status: z.number().int().min(100).max(599).optional(),
              failure: z.enum(failures).optional(),
              slow: z.boolean().optional(),
              count,
            })
            .strict(),
          z
            .object({
              kind: z.literal('logs'),
              level: z.enum(['warn', 'error']),
              keyword: string.refine(isDiagnosticKeyword).optional(),
              count,
            })
            .strict(),
          z
            .object({
              kind: z.literal('mock'),
              api: method.refine(
                (v) =>
                  methods.includes(v) ||
                  forwards.includes(v) ||
                  (/^[a-zA-Z][a-zA-Z0-9]{0,39}$/.test(v) &&
                    !/(secret|password|token|bearer|credential|\d{5})/i.test(v)),
              ),
              outcome: z.enum(mockOutcomes).optional(),
              count,
            })
            .strict(),
        ]),
      })
      .strict(),
  ])
  .superRefine((s, ctx) => {
    const invalid = () => ctx.addIssue({ code: 'custom', message: 'Incompatible parameters' });
    if (
      s.type === 'assert' &&
      s.expect.kind === 'mock' &&
      !methods.includes(s.expect.api) &&
      !forwards.includes(s.expect.api) &&
      !['unsupported', 'unavailable'].includes(s.expect.outcome ?? '')
    )
      invalid();
    if (s.type === 'interact') {
      const a = s.args;
      if (
        [a.ref, a.selector, a.text, a.parent].some((v) => v !== undefined && !v.trim()) ||
        (a.value !== undefined && a.action !== 'input') ||
        (a.direction && a.action !== 'swipe') ||
        ((a.toX !== undefined || a.toY !== undefined) && a.action !== 'drag') ||
        (a.deltaY !== undefined && a.action !== 'scroll') ||
        (a.key && a.action !== 'key') ||
        (a.distance !== undefined && !['swipe', 'pull_refresh', 'load_more'].includes(a.action)) ||
        (a.durationMs !== undefined &&
          !['tap', 'drag', 'long_press', 'swipe', 'pull_refresh', 'load_more'].includes(a.action))
      )
        invalid();
    }
    if (s.type === 'device')
      try {
        resolveDevice(s.device);
      } catch {
        invalid();
      }
    if (
      s.type === 'assert' &&
      s.expect.kind === 'element' &&
      ((s.expect.hidden && (s.expect.count !== undefined || s.expect.value !== undefined)) ||
        (s.expect.value !== undefined && s.expect.count !== undefined && s.expect.count !== 1))
    )
      invalid();
    if (s.type === 'network' && s.latencyMs !== undefined && s.profile !== 'weak') invalid();
    if (s.type === 'mock') {
      const mode = s.outcome ?? (s.error ? 'failure' : 'success');
      if (
        (!s.api && (s.outcome || s.result || s.error)) ||
        (s.result && mode !== 'success') ||
        (s.error && mode === 'success') ||
        Object.keys(s.storage ?? {}).length > 256 ||
        JSON.stringify(s).length > 64000
      )
        invalid();
    }
  });
export const scenarioShape = {
  action: z.enum(['run', 'validate']),
  projectPath: string.optional(),
  sessionId: string.optional(),
  steps: z
    .array(z.unknown())
    .min(1)
    .max(100)
    .describe(
      'Strict steps: wait, navigate, back, reload, interact {args}, device, mock, network, snapshot, screenshot or assert {expect:{kind:route|element|text|mock|network|logs,...}}',
    ),
  timeoutMs: z.number().int().min(100).max(600000).optional(),
  stepTimeoutMs: timeout.optional(),
  outputDir: string.optional(),
  screenshots: z.enum(['off', 'failure', 'all']).optional(),
};
const inputSchema = z.object(scenarioShape);
export type Scenario = z.infer<typeof inputSchema>;
export const parseSteps = z.array(step);
export type Step = z.infer<typeof step>;
