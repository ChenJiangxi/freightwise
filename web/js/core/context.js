// Data loaded at start-up and state shared between pages.

export const CARGO_NAMES = { repl: '补货', non: '非 RBC 拣货', rbc: 'RBC 拣货' };

export const cargoOptions = () => [['all', '全部货类'], ...Object.entries(CARGO_NAMES)];

export const app = {
  /** GET api/analysis: nine-delta direct-shipping baseline, offline pairs, two-lane case. */
  analysis: null,
  /** GET api/network?dt=60&cargo=all: park nodes with layout coordinates and links. */
  network: null,
  /** GET api/sources: data range, build time and file fingerprints. */
  source: null,
  /** GET api/basemap: optional GeoJSON shapes for the coordinate view. */
  basemap: [],
  /** Waiting limits (minutes) available in every snapshot. */
  deltas: [],
  /** Waiting limit shared by 成本与装载, 线路分析 and 园区路网. */
  dt: 60,
};

/** Direct-shipping baseline for the shared waiting limit. */
export const baseline = (dt = app.dt) => app.analysis.deltas[dt];

/** Standard route parameters (minutes, price) from the start-up network payload. */
export function routeInfo(o, d) {
  return app.network.links.find(link => link.o === o && link.d === d);
}
