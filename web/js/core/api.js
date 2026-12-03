// Same-origin JSON API access. Large snapshots are fetched once and shared by all pages.

export async function getJSON(path, fallbackMessage) {
  const response = await fetch(path);
  let body = null;
  try {
    body = await response.json();
  } catch {
    // Non-JSON error page; fall through to the generic message.
  }
  if (!response.ok) throw new Error(body?.error || fallbackMessage || `${path} · HTTP ${response.status}`);
  return body;
}

const shared = new Map();

/** Fetch a snapshot once; a failed request is forgotten so “重试” can try again. */
export function loadOnce(path, fallbackMessage) {
  if (!shared.has(path)) {
    const request = getJSON(path, fallbackMessage).catch(error => {
      shared.delete(path);
      throw error;
    });
    shared.set(path, request);
  }
  return shared.get(path);
}

export const loadSimulations = () => loadOnce('api/simulations', '仿真结果未读取成功。');
export const loadBounds = () => loadOnce('api/bounds', '优化边界未读取成功。');
export const loadStructure = () => loadOnce('api/structure', '货流结构结果读取失败');
export const loadReplayIndex = () => loadOnce('api/replay/index', '回放数据读取失败');
export const loadWindows = () => loadOnce('api/windows', '按线路时限测算读取失败');
export const loadHeuristics = () => loadOnce('api/heuristics', '启发式实验结果读取失败');
export const loadV13 = () => loadOnce('api/v13', '神经运筹 V13 结果读取失败').catch(() => null);
export const loadV11 = () => loadOnce('api/v11', '神经运筹 V11 结果读取失败').catch(() => null);
