import type { EtaEstimate } from '@/shared/types';
import { query, type Db } from './db';

export interface EtaItem {
  stationCode: string;
  prepMinutes: number;
  qty: number;
  /** Chosen options beyond the defaults add a little handling time. */
  optionCount: number;
}
export interface EtaInputs {
  items: EtaItem[];
  /** Station code → how many items it works on at once. */
  capacity: Record<string, number>;
  /** Station code → minutes of work already queued there by other orders. */
  queue: Record<string, number>;
  baseMin: number;
  baseMax: number;
}

/** Effort of one cart line: the first unit costs full time, each further unit a third (batching). */
export const lineEffort = (item: EtaItem) =>
  item.prepMinutes * (1 + 0.1 * Math.min(item.optionCount, 4)) * (1 + 0.35 * (item.qty - 1));

/**
 * Rule-based, explainable preparation estimate (no model, no paid service).
 *
 * - Stations work in parallel, so an order takes as long as its slowest
 *   station, not the sum of every item.
 * - Inside a station, items share the station's capacity: the time is the
 *   larger of the longest single item and the total work divided by capacity.
 * - Work already queued at a station by other orders pushes this one back.
 * - The result never drops below the shop's usual window (10–15 minutes by
 *   default) and is allowed to exceed it for large orders or a busy kitchen.
 */
export function estimate(input: EtaInputs): EtaEstimate {
  const byStation = new Map<string, number[]>();
  for (const item of input.items) {
    byStation.set(item.stationCode, [...(byStation.get(item.stationCode) ?? []), lineEffort(item)]);
  }
  let longest = 0;
  let queued = 0;
  const stations = [...byStation.entries()].map(([code, efforts]) => {
    const capacity = Math.max(1, input.capacity[code] ?? 1);
    const work = Math.max(Math.max(...efforts), efforts.reduce((a, b) => a + b, 0) / capacity);
    const queue = (input.queue[code] ?? 0) / capacity;
    longest = Math.max(longest, work + queue);
    queued = Math.max(queued, queue);
    return { code, workMinutes: Math.round(work), queueMinutes: Math.round(queue) };
  });

  const HANDOVER_MINUTES = 2;
  const needed = Math.ceil(longest + HANDOVER_MINUTES);
  const min = Math.max(input.baseMin, needed);
  const max = Math.max(input.baseMax, Math.ceil(needed * 1.25) + 2, min + (input.baseMax - input.baseMin));
  // An explanation is owed only when the order cannot fit the shop's usual window.
  const reason = needed <= input.baseMax ? 'baseline' : queued >= 5 ? 'busy' : 'large_order';
  return { minMinutes: min, maxMinutes: max, reason, stations };
}

/** Station capacities and the work still queued at each one for a branch. */
export async function stationLoad(db: Db, branchId: number, excludeOrderId?: number) {
  const stations = await query<{ code: string; capacity: number }>(
    'select code, capacity from stations where branch_id = $1',
    [branchId],
    db,
  );
  const pending = await query<{
    station_code: string;
    prep_minutes: number;
    qty: number;
    options: unknown[];
  }>(
    `select i.station_code, i.prep_minutes, i.qty, i.options
       from order_items i
       join orders o on o.id = i.order_id
      where o.branch_id = $1 and o.status in ('accepted', 'preparing') and i.ready_at is null
        and ($2::bigint is null or o.id <> $2)`,
    [branchId, excludeOrderId ?? null],
    db,
  );
  const queue: Record<string, number> = {};
  for (const item of pending) {
    queue[item.station_code] =
      (queue[item.station_code] ?? 0) +
      lineEffort({
        stationCode: item.station_code,
        prepMinutes: item.prep_minutes,
        qty: item.qty,
        optionCount: item.options.length,
      });
  }
  return { capacity: Object.fromEntries(stations.map((s) => [s.code, s.capacity])), queue };
}
