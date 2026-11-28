// Delegated DOM events. Pages are re-rendered with innerHTML, so handlers attach once to
// the document and match elements by selector.

const registry = new Map();

/**
 * on('click', '[data-sim]', (element, event) => …)
 * Every matching handler runs, in registration order.
 */
export function on(type, selector, handler) {
  if (!registry.has(type)) {
    registry.set(type, []);
    document.addEventListener(type, event => {
      if (!(event.target instanceof Element)) return;
      for (const [match, run] of registry.get(type)) {
        const element = event.target.closest(match);
        if (element) run(element, event);
      }
    });
  }
  registry.get(type).push([selector, handler]);
}

const actions = new Map();

/** Named actions triggered by data-action="name" anywhere on the page. */
export function registerActions(map) {
  for (const [name, run] of Object.entries(map)) {
    if (actions.has(name)) throw new Error(`Duplicate action: ${name}`);
    actions.set(name, run);
  }
}

on('click', '[data-action]', (element, event) => {
  const run = actions.get(element.dataset.action);
  if (run) run(element, event);
});

/** Treat Enter/Space on an SVG “button” like a click. */
on('keydown', '[role="button"][tabindex]', (element, event) => {
  if (element instanceof HTMLButtonElement) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }
});
