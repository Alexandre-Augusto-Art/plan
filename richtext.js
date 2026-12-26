// Texto com negrito, itálico e links, guardado como trechos { t, b, i, a }.
// A tela é montada a partir dos trechos, nunca de HTML, venha de onde vier.
import { safeUrl } from "./core.js";
import { h } from "./ui.js";

export function showRuns(node, runs) {
  node.replaceChildren(...runs.map(({ t, b, i, a }) => {
    let part = document.createTextNode(t);
    if (b) part = h("b", part);
    if (i) part = h("i", part);
    if (a) part = h("a", { href: a, target: "_blank", rel: "noopener" }, part);
    return part;
  }));
}

export function readRuns(node) {
  const runs = [];
  const add = (t, marks) => {
    const last = runs.at(-1);
    if (last && last.b === marks.b && last.i === marks.i && last.a === marks.a) last.t += t;
    else if (t) runs.push({ t, ...marks });
  };
  const walk = (parent, marks) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) add(child.data.replaceAll("\u00a0", " "), marks);
      else if (child.nodeName === "BR") add("\n", marks);
      else {
        const link = child.nodeName === "A" && safeUrl(child.href);
        walk(child, {
          ...marks,
          ...(["B", "STRONG"].includes(child.nodeName) && { b: 1 }),
          ...(["I", "EM"].includes(child.nodeName) && { i: 1 }),
          ...(link && { a: link }),
        });
      }
    }
  };
  walk(node, {});
  // O navegador deixa uma quebra sozinha em campos vazios.
  return runs.length === 1 && runs[0].t === "\n" ? [] : runs;
}

export const textOf = (runs) => runs.map((run) => run.t).join("");

export function sliceRuns(runs, from, to = Infinity) {
  let at = 0;
  return runs.flatMap((run) => {
    const t = run.t.slice(Math.max(0, from - at), Math.max(0, to - at));
    at += run.t.length;
    return t ? [{ ...run, t }] : [];
  });
}

const URLS = /https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]/g;
export function linkify(runs) {
  return runs.flatMap((run) => {
    if (run.a) return [run];
    const out = [];
    let at = 0;
    for (const { 0: found, index } of run.t.matchAll(URLS)) {
      if (!safeUrl(found)) continue;
      out.push({ ...run, t: run.t.slice(at, index) }, { ...run, t: found, a: safeUrl(found) });
      at = index + found.length;
    }
    return [...out, { ...run, t: run.t.slice(at) }].filter(({ t }) => t);
  });
}

// Posição do cursor em número de caracteres.
const size = (node) => (node.nodeType === Node.TEXT_NODE ? node.length
  : node.nodeName === "BR" ? 1 : [...node.childNodes].reduce((sum, child) => sum + size(child), 0));

export function selectionIn(node) {
  const selection = getSelection();
  if (!selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!node.contains(range.startContainer) || !node.contains(range.endContainer)) return null;
  const until = (container, offset) => {
    const before = document.createRange();
    before.selectNodeContents(node);
    before.setEnd(container, offset);
    return size(before.cloneContents());
  };
  return { from: until(range.startContainer, range.startOffset), to: until(range.endContainer, range.endOffset) };
}

export function select(node, from, to = from) {
  const point = (offset) => {
    let left = offset;
    const find = (parent) => {
      for (const child of parent.childNodes) {
        const length = size(child);
        if (child.nodeType === Node.TEXT_NODE && left <= length) return [child, left];
        if (child.childNodes.length && left <= length) return find(child);
        left -= length;
      }
      return null;
    };
    return find(node) ?? [node, node.childNodes.length];
  };
  node.focus({ preventScroll: true });
  const range = document.createRange();
  range.setStart(...point(from));
  range.setEnd(...point(to));
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}
