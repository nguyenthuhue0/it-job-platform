import recruiterService from '@/services/recruiterService';
import { getToken } from '@/utils/authStorage';
import { onDataChanged } from '@/utils/liveEvents';
import { useCallback, useEffect, useState } from 'react';

// Small shared cache so the sidebar, dashboard and pages don't refetch on every render.
let cache = null;
let cachedAt = 0;
let cacheToken = null; // cache belongs to one logged-in account
let inflight = null;
const TTL = 30 * 1000;
const listeners = new Set();

const fetchUsage = async (force = false) => {
  const token = getToken();
  if (token !== cacheToken) {
    cache = null;
    inflight = null;
    cacheToken = token;
  }
  if (!force && cache && Date.now() - cachedAt < TTL) return cache;
  if (!inflight || force) {
    const mine = (inflight = recruiterService
      .getPlanUsage()
      .then((res) => {
        if (inflight !== mine || getToken() !== token) return cache; // superseded by a newer request / another account
        cache = res?.data || null;
        cachedAt = Date.now();
        listeners.forEach((fn) => fn(cache));
        return cache;
      })
      .finally(() => {
        if (inflight === mine) inflight = null;
      }));
  }
  return inflight;
};

/** Call after a purchase / job change so every card updates. */
export const refreshPlanUsage = () => fetchUsage(true).catch(() => null);

// Admin approves/refunds a plan, a job is posted, a plan is edited... -> every card and the header badge update by themselves
let timer = null;
onDataChanged((path) => {
  if (!listeners.size || !/payment|subscription|service-plan|banners|^\/jobs/.test(path)) return;
  clearTimeout(timer);
  timer = setTimeout(refreshPlanUsage, 350);
});

/**
 * Current plan, limits and live usage for the logged-in recruiter.
 * usage.features[] = { key, label, type, enabled, limit, unlimited, used, remaining, exceeded, upgrade_plans[] }
 * usage.plans[] = every plan, cheapest first, with `action`: current | included | buy | renew | upgrade | downgrade
 * usage.period = { start, end } of the current quota cycle
 */
export default function usePlanUsage() {
  const fresh = cacheToken === getToken() ? cache : null;
  const [usage, setUsage] = useState(fresh);
  const [loading, setLoading] = useState(!fresh);

  useEffect(() => {
    const onChange = (u) => setUsage(u);
    listeners.add(onChange);
    fetchUsage()
      .then((u) => u && setUsage(u))
      .catch(() => {})
      .finally(() => setLoading(false));
    return () => listeners.delete(onChange);
  }, []);

  const feature = useCallback((key) => usage?.features?.find((f) => f.key === key) || null, [usage]);

  return { usage, loading, feature, refresh: refreshPlanUsage };
}

/** "Startup (250.000đ), Premium (500.000đ)" */
export const planListText = (plans = []) =>
  plans.map((p) => (Number(p.price) > 0 ? `${p.name} (${Number(p.price).toLocaleString('vi-VN')}đ)` : `${p.name} (miễn phí)`)).join(', ');
