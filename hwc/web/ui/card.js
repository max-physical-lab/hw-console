// A light control card (look/components.css .card): its title as the card's head, then its children.
import { el } from './dom.js';

/** @param {string} title @param {...(Node | string)} children @returns {HTMLElement} */
export const card = (title, ...children) => el('section', { class: 'card' }, el('h2', {}, title), ...children);
