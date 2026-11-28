// Entry point: load the shared start-up data, register every page, start the router.

import { getJSON } from './core/api.js';
import { app } from './core/context.js';
import { registerPage, start } from './core/router.js';
import directions from './pages/directions.js';
import { capacityPage, structurePage, upstreamPage } from './pages/flow.js';
import insights from './pages/insights.js';
import lanes from './pages/lanes.js';
import network from './pages/network.js';
import overview from './pages/overview.js';
import playback from './pages/playback.js';
import replay from './pages/replay.js';
import simulations from './pages/simulations.js';
import summary from './pages/summary.js';
import windows from './pages/windows.js';

const PAGES = [summary, playback, simulations, overview, network, lanes, insights, structurePage, upstreamPage, directions, windows, capacityPage, replay];

async function boot() {
  const [analysis, network0, source] = await Promise.all([
    getJSON('api/analysis'),
    getJSON('api/network?dt=60&cargo=all'),
    getJSON('api/sources'),
  ]);
  const basemap = source.basemapFile ? await getJSON('api/basemap') : [];
  Object.assign(app, {
    analysis,
    network: network0,
    source,
    basemap,
    deltas: Object.keys(analysis.deltas).map(Number).sort((a, b) => a - b),
  });
  PAGES.forEach(registerPage);
  start();
}

boot().catch(error => {
  console.error(error);
  document.querySelector('#main').innerHTML = '<h1>数据服务暂时不可用</h1><p class="page-desc">请确认分析服务已启动，刷新页面重试。</p>';
});
