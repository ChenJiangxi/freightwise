// The single <dialog> used for details, evidence tables and methodology notes.

import { on, registerActions } from './events.js';
import { icon } from './ui.js';

const modal = document.querySelector('#modal');
const body = document.querySelector('#modalBody');

export function showModal(title, html) {
  body.innerHTML = `<div class="modalhead"><h2 id="modalTitle">${title}</h2><button type="button" class="iconbtn" aria-label="关闭" data-action="closeModal">${icon('x')}</button></div>${html}`;
  if (!modal.open) modal.showModal();
}

export const closeModal = () => modal.open && modal.close();

export const modalOpen = () => modal.open;

registerActions({ closeModal });

// Click on the backdrop (outside the dialog box) closes it.
on('click', '#modal', (element, event) => {
  if (event.target !== modal) return;
  const box = modal.getBoundingClientRect();
  const outside =
    event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  if (outside) modal.close();
});
