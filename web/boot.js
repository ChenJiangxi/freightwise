'use strict';
async function startCenter() {
  async function read(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(path + ' · HTTP ' + response.status);
    return response.json();
  }
  const [analysis, network, source] = await Promise.all([
    read('api/analysis'), read('api/network?dt=60&cargo=all'), read('api/sources')
  ]);
  const basemap = source.basemapFile ? await read('api/basemap') : [];
  Object.assign(window, { DIAG_DATA: analysis, INITIAL_NETWORK: network, DATA_SOURCE: source, LOCAL_MAP: basemap });
  for (const name of ['network.js', 'insights.js', 'simulations.js', 'structure.js', 'directions.js', 'playback.js', 'app.js']) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = name;
      script.onload = resolve;
      script.onerror = reject;
      document.body.append(script);
    });
  }
}
startCenter().catch(() => {
  document.querySelector('#main').innerHTML = '<h1>数据服务暂时不可用</h1><p>请确认分析服务已启动，刷新页面重试。</p>';
});
