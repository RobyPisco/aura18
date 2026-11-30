import { dbToFader, faderToDb } from './xr18Math.js';
import type { BandDevice, MonitorBusRules, MonitorConfigState } from './types.js';

/**
 * Monitor mixes (bus indexes 0..5) a device may control. null = all six (monitor_all, engineer,
 * admin). Devices configured before multi-mix support keep their single assignedBus.
 */
export function deviceBuses(device: Pick<BandDevice, 'role' | 'assignedBus' | 'assignedBuses'> | null | undefined): number[] | null {
  if (!device || device.role !== 'monitor_bus') return null;
  const list = (device.assignedBuses ?? []).filter((b) => Number.isInteger(b) && b >= 0 && b <= 5);
  return list.length ? [...new Set(list)].sort((a, b) => a - b) : [device.assignedBus ?? 0];
}

/**
 * What musicians may see and touch on a Monitor Bus, from its assigned IEM template.
 * null = no template (no restriction). Shared by the server (enforcement) and the app (UI).
 */
export function getMonitorBusRules(config: MonitorConfigState | null | undefined, busIndex: number): MonitorBusRules | null {
  const id = config?.buses?.[busIndex]?.templateId;
  const t = id ? config?.templates?.find((x) => x.id === id) : undefined;
  if (!t) return null;
  return {
    visible: t.channels.filter((c) => c.visible || c.editable).map((c) => c.stripId),
    editable: t.channels.filter((c) => c.editable).map((c) => c.stripId),
    canMaster: t.canMaster,
    canMoreMe: t.canMoreMe,
  };
}

/** Lowest point the loudest member can be pulled to, so the group keeps its balance */
const GROUP_FLOOR_DB = -60;

/** A group fader shows its loudest member (0..1 fader law) */
export function groupLevel(memberLevels: number[]): number {
  return memberLevels.length ? Math.max(...memberLevels) : 0;
}

/**
 * Move a personal group like a DCA: every member changes by the same number of dB, so the
 * mix inside the group stays the same. Members at -oo stay there. Returns the new levels.
 */
export function moveGroup(memberLevels: number[], target: number): number[] {
  const current = groupLevel(memberLevels);
  const curDb = faderToDb(current);
  if (!Number.isFinite(curDb)) {
    // Every member is at -oo: there is no balance to keep, bring them all up together
    return memberLevels.map(() => target);
  }
  const targetDb = Math.max(GROUP_FLOOR_DB, Number.isFinite(faderToDb(target)) ? faderToDb(target) : GROUP_FLOOR_DB);
  const delta = Math.min(10, targetDb) - curDb;
  return memberLevels.map((lvl) => {
    const db = faderToDb(lvl);
    if (!Number.isFinite(db)) return lvl;
    return dbToFader(Math.min(10, db + delta));
  });
}
