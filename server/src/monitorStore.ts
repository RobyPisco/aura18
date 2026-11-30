import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  MonitorBusConfig,
  MonitorBusRules,
  MonitorConfigState,
  MonitorLayout,
  MonitorTemplate,
  MonitorTemplateChannel,
} from '@aura18/shared';
import { getMonitorBusRules } from '@aura18/shared';
import { dataFile } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = dataFile('monitor.json');

const BUS_COUNT = 6;
const MAX_IDS = 64;
const MAX_ID_LEN = 32;
const MAX_GROUPS = 8;
const MAX_TEMPLATES = 32;
/** Sources that can feed a monitor bus: ch/01..ch/16, aux, fxrtn/1..4 */
const SOURCE_ID_RE = /^(ch\/(0[1-9]|1[0-6])|aux|fxrtn\/[1-4])$/;

const defaultBus = (): MonitorBusConfig => ({ protectFromSnapshots: true, templateId: null });

const clean = (ids: unknown): string[] =>
  Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string' && x.length <= MAX_ID_LEN).slice(0, MAX_IDS) : [];
const cleanSources = (ids: unknown): string[] => [...new Set(clean(ids).filter((x) => SOURCE_ID_RE.test(x)))];
const clamp01 = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;

/** Validate a template coming from a client (never trust its shape) */
export function sanitizeTemplate(raw: unknown): MonitorTemplate | null {
  const t = raw as Partial<MonitorTemplate> | null;
  if (!t || typeof t.id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(t.id)) return null;
  const seen = new Set<string>();
  const channels: MonitorTemplateChannel[] = (Array.isArray(t.channels) ? t.channels : [])
    .filter((c) => c && typeof c.stripId === 'string' && SOURCE_ID_RE.test(c.stripId) && !seen.has(c.stripId) && seen.add(c.stripId))
    .slice(0, 21)
    .map((c) => {
      const visible = Boolean(c.visible) || Boolean(c.editable);
      return {
        stripId: c.stripId,
        visible,
        editable: Boolean(c.editable) && visible,
        level: clamp01(c.level, 0),
        on: c.on !== false,
        ...(typeof c.pan === 'number' ? { pan: clamp01(c.pan, 0.5) } : {}),
      };
    });
  return {
    id: t.id,
    name: (typeof t.name === 'string' ? t.name.trim() : '').slice(0, 32) || 'Modello',
    channels,
    order: cleanSources(t.order),
    me: cleanSources(t.me),
    canMaster: t.canMaster !== false,
    canMoreMe: t.canMoreMe !== false,
    ...(typeof t.masterLevel === 'number' ? { masterLevel: clamp01(t.masterLevel, 0.75) } : {}),
    updatedAt: Date.now(),
  };
}

/** Personal Monitoring config: per-bus options, IEM templates, per-device layouts (persisted) */
export class MonitorStore {
  private data: MonitorConfigState = {
    buses: Array.from({ length: BUS_COUNT }, defaultBus),
    templates: [],
    layouts: {},
  };

  constructor(private readonly file: string = DEFAULT_FILE) {
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.file)) return;
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<MonitorConfigState>;
      if (Array.isArray(parsed.buses)) {
        this.data.buses = this.data.buses.map((def, i) => ({ ...def, ...(parsed.buses?.[i] ?? {}) }));
      }
      if (Array.isArray(parsed.templates)) {
        this.data.templates = parsed.templates.map(sanitizeTemplate).filter((t): t is MonitorTemplate => t !== null);
      }
      if (parsed.layouts && typeof parsed.layouts === 'object') this.data.layouts = parsed.layouts;
    } catch {
      // keep defaults
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      console.error('[monitorStore] salvataggio fallito:', err);
    }
  }

  public getState(): MonitorConfigState {
    return this.data;
  }

  /** Bus indexes (0..5) that Song/Snapshot recalls must leave untouched */
  public getProtectedBuses(): number[] {
    return this.data.buses.flatMap((b, i) => (b.protectFromSnapshots ? [i] : []));
  }

  public setBusConfig(busIndex: number, patch: Partial<MonitorBusConfig>): boolean {
    const bus = this.data.buses[busIndex];
    if (!Number.isInteger(busIndex) || !bus) return false;
    if (typeof patch.protectFromSnapshots === 'boolean') bus.protectFromSnapshots = patch.protectFromSnapshots;
    this.save();
    return true;
  }

  public setLayout(deviceId: string, busIndex: number, layout: MonitorLayout): boolean {
    if (!deviceId || !Number.isInteger(busIndex) || busIndex < 0 || busIndex >= BUS_COUNT) return false;
    const perDevice = (this.data.layouts[deviceId] ??= {});
    const groups = (Array.isArray(layout?.groups) ? layout.groups : [])
      .filter((g) => g && typeof g.id === 'string' && typeof g.name === 'string')
      .slice(0, MAX_GROUPS)
      .map((g) => ({
        id: g.id.slice(0, MAX_ID_LEN),
        name: g.name.trim().slice(0, 24) || 'Gruppo',
        members: clean(g.members).slice(0, 24),
      }));
    perDevice[String(busIndex)] = {
      order: clean(layout?.order),
      hidden: clean(layout?.hidden),
      me: clean(layout?.me),
      groups,
    };
    this.save();
    return true;
  }

  // ---------------------------------------------------------------- IEM templates

  public getTemplate(id: string | null | undefined): MonitorTemplate | undefined {
    return id ? this.data.templates.find((t) => t.id === id) : undefined;
  }

  public saveTemplate(raw: unknown): MonitorTemplate | null {
    const t = sanitizeTemplate(raw);
    if (!t) return null;
    const i = this.data.templates.findIndex((x) => x.id === t.id);
    if (i >= 0) this.data.templates[i] = t;
    else if (this.data.templates.length < MAX_TEMPLATES) this.data.templates.push(t);
    else return null;
    this.save();
    return t;
  }

  /** Deleting a template also removes it from the buses using it (they become unrestricted) */
  public deleteTemplate(id: string): boolean {
    const before = this.data.templates.length;
    this.data.templates = this.data.templates.filter((t) => t.id !== id);
    for (const b of this.data.buses) if (b.templateId === id) b.templateId = null;
    this.save();
    return this.data.templates.length !== before;
  }

  /** Assign (or clear) a bus template. `resetLayouts` drops the musicians' personal layouts. */
  public assignTemplate(busIndex: number, templateId: string | null, resetLayouts: boolean): boolean {
    const bus = this.data.buses[busIndex];
    if (!Number.isInteger(busIndex) || !bus) return false;
    if (templateId !== null && !this.getTemplate(templateId)) return false;
    bus.templateId = templateId;
    if (resetLayouts) {
      for (const perDevice of Object.values(this.data.layouts)) delete perDevice[String(busIndex)];
    }
    this.save();
    return true;
  }

  /**
   * Profile load: replace templates and per-bus settings (personal layouts of the musicians'
   * devices are kept). Everything is validated as if it came from a client.
   */
  public replaceShared(cfg: { buses?: unknown; templates?: unknown }): void {
    const templates = (Array.isArray(cfg.templates) ? cfg.templates : [])
      .map(sanitizeTemplate)
      .filter((t): t is MonitorTemplate => t !== null)
      .slice(0, MAX_TEMPLATES);
    const ids = new Set(templates.map((t) => t.id));
    const buses = Array.isArray(cfg.buses) ? (cfg.buses as Partial<MonitorBusConfig>[]) : [];
    this.data.templates = templates;
    this.data.buses = Array.from({ length: BUS_COUNT }, (_, i) => ({
      protectFromSnapshots: buses[i]?.protectFromSnapshots !== false,
      templateId: typeof buses[i]?.templateId === 'string' && ids.has(buses[i]!.templateId!) ? buses[i]!.templateId! : null,
    }));
    this.save();
  }

  /** What musicians may see and touch on a bus (null = no template, no restriction) */
  public getBusRules(busIndex: number): MonitorBusRules | null {
    return getMonitorBusRules(this.data, busIndex);
  }
}
