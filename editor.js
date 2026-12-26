// Página de um projeto: uma lista de blocos editáveis.
import { STATUS, safeUrl } from "./core.js";
import { MODELS, createHub, embed } from "./embed.js";
import { icon } from "./icons.js";
import { image, imageUrl, saveImage } from "./images.js";
import { linkify, readRuns, select, selectionIn, showRuns, sliceRuns, textOf } from "./richtext.js";
import { openShare } from "./share.js";
import { request, tryChange } from "./state.js";
import { h, openForm, toast } from "./ui.js";

const TYPES = [
  ["text", "Texto", "Comece a escrever"],
  ["h1", "Título", "Letra grande"],
  ["h2", "Subtítulo", "Letra média"],
  ["bullet", "Lista", "Com marcadores"],
  ["number", "Lista numerada", "1, 2, 3"],
  ["todo", "Lista de tarefas", "Com caixas para marcar"],
  ["quote", "Citação", "Texto em destaque"],
  ["code", "Código", "Letra de máquina"],
  ["divider", "Divisória", "Linha entre partes"],
  ["image", "Imagem", "Do seu aparelho"],
  ["link", "Cartão de link", "Um site em destaque"],
  ["embed", "Interativo", "Gráficos e calculadoras em código"],
];
const NO_TEXT = ["divider", "link", "embed"];
const LISTS = ["bullet", "number", "todo"];
const PLACEHOLDER = { text: "Escreva, ou digite / para ver os blocos", h1: "Título", h2: "Subtítulo", image: "Legenda", quote: "Citação", code: "Código" };
// Atalhos no começo da linha, como no Markdown.
const SHORTCUTS = [[/^#\s/, "h1"], [/^#{2,3}\s/, "h2"], [/^[-*•]\s(?!\[)/, "bullet"], [/^\d{1,3}[.)]\s/, "number"], [/^(?:- )?\[[ x]?\]\s/i, "todo"], [/^>\s/, "quote"]];
const newId = () => crypto.randomUUID().slice(0, 13);
const plainText = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function createEditor(project, areas) {
  const { id } = project;
  let updated = null;
  let blocks = [];
  let saved = new Map(); // id -> texto do bloco como está gravado
  let current = null; // último bloco com o cursor
  let menu = null;
  let timer;
  let queue = Promise.resolve();
  const nodes = new Map();
  const hub = createHub();

  // --- Gravar ---------------------------------------------------------------
  const status = h("span.muted.save-state", { role: "status" });
  const dirty = () => blocks.some((block) => saved.get(block.id) !== JSON.stringify(block)) || saved.size !== blocks.length;
  const flush = () => {
    clearTimeout(timer);
    queue = queue.then(async () => {
      if (updated === null || !dirty()) return;
      const now = new Map(blocks.map((block) => [block.id, JSON.stringify(block)]));
      const save = [...now].filter(([key, text]) => saved.get(key) !== text).map(([, text]) => JSON.parse(text));
      const remove = [...saved.keys()].filter((key) => !now.has(key));
      try {
        ({ updated } = await request("PUT", `projects/${id}/blocks`, { save, remove }));
        saved = now;
        status.textContent = "Salvo";
      } catch (error) {
        status.textContent = `Não salvo: ${error.message}`;
        timer = setTimeout(flush, 5000);
      }
    });
    return queue;
  };
  const touch = () => {
    status.textContent = "Salvando…";
    clearTimeout(timer);
    timer = setTimeout(flush, 500);
  };
  async function saveMeta(changes) {
    try {
      ({ updated } = await request("PATCH", `projects/${id}`, changes));
      status.textContent = "Salvo";
    } catch (error) {
      status.textContent = `Não salvo: ${error.message}`;
    }
  }

  // --- Lista de blocos --------------------------------------------------------
  const list = h("div.blocks");
  const indexOf = (block) => blocks.indexOf(block);
  const fieldOf = (block) => nodes.get(block?.id)?.querySelector("[contenteditable]");
  const blockOf = (node) => blocks.find((block) => block.id === node?.closest?.(".block")?.dataset.id);
  const hasText = (block) => Boolean(block) && !NO_TEXT.includes(block.type) && block.type !== "image";

  function insert(at, block) {
    const before = blocks[at - 1]?.pos;
    const after = blocks[at]?.pos;
    let pos = before === undefined ? (after ?? 2) - 1 : after === undefined ? before + 1 : (before + after) / 2;
    if (pos === before || pos === after) { // acabou o espaço entre os números
      blocks.forEach((other, i) => { other.pos = i < at ? i + 1 : i + 2; });
      pos = at + 1;
    }
    const full = { id: newId(), runs: [], ...block, pos };
    blocks.splice(at, 0, full);
    const node = draw(full);
    if (blocks[at + 1]) nodes.get(blocks[at + 1].id).before(node);
    else list.append(node);
    touch();
    return full;
  }
  function remove(block) {
    blocks.splice(indexOf(block), 1);
    nodes.get(block.id).remove();
    nodes.delete(block.id);
    if (current === block) current = null;
    touch();
  }
  function redraw(block) {
    const old = nodes.get(block.id);
    old.replaceWith(draw(block));
  }
  function change(block, changes) {
    Object.assign(block, changes);
    if (block.type !== "todo") delete block.done;
    redraw(block);
    touch();
  }
  function focus(block, from = 0, to = from) {
    const field = fieldOf(block);
    if (!field) return;
    select(field, from, to);
    nodes.get(block.id).scrollIntoView({ block: "nearest" });
  }
  const focusEnd = (block) => focus(block, textOf(block.runs).length);
  function move(block, to) {
    const from = indexOf(block);
    if (to < 0 || to > blocks.length || to === from || to === from + 1) return;
    blocks.splice(from, 1);
    nodes.get(block.id).remove();
    insert(to > from ? to - 1 : to, block);
  }
  function removeWithUndo(block) {
    const at = indexOf(block);
    remove(block);
    if (!blocks.length) insert(0, { type: "text" });
    toast("Bloco excluído", { label: "Desfazer", run: () => insert(Math.min(at, blocks.length), { ...block, id: newId() }) });
  }

  function draw(block) {
    const { type } = block;
    const field = !NO_TEXT.includes(type) && h("div.text", {
      contentEditable: "true", role: "textbox", "aria-multiline": "true",
      "aria-label": TYPES.find(([name]) => name === type)[1], "data-placeholder": PLACEHOLDER[type] ?? "Item",
    });
    if (field) {
      field.spellcheck = type !== "code";
      showRuns(field, block.runs);
    }
    const handle = h("button.ghost.handle", {
      type: "button", draggable: true, "aria-label": "Opções do bloco", title: "Clique para opções, arraste para mover",
      onclick: () => openOptions(block),
      ondragstart: (event) => {
        dragged = block;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", "");
        event.dataTransfer.setDragImage(nodes.get(block.id), 0, 0);
      },
      ondragend: () => { dragged = null; mark(null); },
    }, icon("grip"));
    const content = {
      divider: () => h("hr"),
      image: () => h("figure",
        h("button.ghost.zoom", { type: "button", "aria-label": "Ampliar a imagem", onclick: () => zoom(block) }, image(block.file, textOf(block.runs))), field),
      link: () => h("a.bookmark", { href: block.url, target: "_blank", rel: "noopener" }, icon("link"),
        h("span", h("strong", textOf(block.runs) || new URL(block.url).host || block.url), h("small", block.url))),
      embed: () => embed(block, hub, touch),
      todo: () => [h("input", {
        type: "checkbox", checked: block.done === true, "aria-label": "Concluir",
        onchange: (event) => { block.done = event.target.checked; node.classList.toggle("checked", block.done); touch(); },
      }), field],
      bullet: () => [h("span.marker", "•"), field],
      number: () => [h("span.marker"), field],
    }[type]?.() ?? field;
    const node = h(`div.block${block.done ? ".checked" : ""}`, { "data-id": block.id, "data-type": type }, handle, content);
    nodes.set(block.id, node);
    return node;
  }

  async function zoom(block) {
    const url = await imageUrl(block.file);
    if (!url) return;
    const dialog = document.querySelector("dialog");
    dialog.setAttribute("aria-label", "Imagem ampliada");
    dialog.replaceChildren(h("button.ghost.zoomed", { type: "button", "aria-label": "Fechar", onclick: () => dialog.close() },
      h("img", { src: url, alt: textOf(block.runs) })));
    dialog.showModal();
  }

  // --- Menus --------------------------------------------------------------------
  function closeMenu() {
    menu?.node.remove();
    menu = null;
  }
  // `slash`: o cursor fica no texto e o que se digita filtra a lista.
  function openMenu(anchor, entries, { slash = false } = {}) {
    closeMenu();
    const node = h("div.block-menu", { role: "menu" });
    menu = { node, entries, slash, active: 0, shown: entries, filter: "" };
    drawMenu();
    anchor.append(node);
    const room = innerHeight - anchor.getBoundingClientRect().bottom;
    if (room < node.offsetHeight + 12 && anchor.getBoundingClientRect().top > node.offsetHeight + 12) node.classList.add("above");
    if (!slash) node.querySelector("button")?.focus();
  }
  function drawMenu() {
    const words = plainText(menu.filter);
    menu.shown = menu.entries.filter(({ label }) => plainText(label).includes(words));
    menu.active = Math.max(0, Math.min(menu.active, menu.shown.length - 1));
    menu.node.replaceChildren(...menu.shown.map(({ label, hint, danger, run }, i) => h(`button.row${danger ? ".late" : ""}`, {
      type: "button", role: "menuitem", "data-active": menu.slash && i === menu.active && "true",
      onpointerdown: (event) => { if (menu.slash) event.preventDefault(); },
      onclick: () => { closeMenu(); run(); },
    }, h("span", label), hint && h("small.muted", hint))));
    if (!menu.shown.length) menu.node.replaceChildren(h("p.muted", "Nenhum bloco com esse nome."));
    menu.node.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }
  const typeEntries = (run) => TYPES.map(([type, label, hint]) => ({ label, hint, run: () => run(type) }));

  // Transforma o bloco, ou põe um novo depois dele quando já há conteúdo.
  function apply(block, type) {
    const empty = hasText(block) && !textOf(block.runs);
    if (type === "image") return pickImages(block);
    if (type === "link") return askCard(block);
    if (type === "embed") {
      const added = insert(indexOf(block) + 1, { type, code: MODELS["Gráfico"], values: {} });
      if (empty) remove(block);
      if (!blocks[indexOf(added) + 1]) insert(blocks.length, { type: "text" });
      return editCode(added);
    }
    if (type === "divider") {
      const line = insert(indexOf(block) + 1, { type });
      if (empty) remove(block);
      const next = blocks[indexOf(line) + 1];
      return focus(hasText(next) ? next : insert(indexOf(line) + 1, { type: "text" }));
    }
    change(block, { type });
    return focusEnd(block);
  }
  const editCode = (block) => {
    nodes.get(block.id).querySelector(".embed").edit(true);
    nodes.get(block.id).scrollIntoView({ block: "nearest" });
  };
  function openOptions(block) {
    const at = indexOf(block);
    const node = nodes.get(block.id);
    openMenu(node, [
      block.type === "embed" && { label: "Editar código", run: () => editCode(block) },
      block.type === "image" && { label: "Usar como capa", run: () => { saveMeta({ cover: block.file }); toast("Capa do projeto trocada"); } },
      block.type === "link" && { label: "Editar link", run: () => askCard(block, true) },
      at > 0 && { label: "Mover para cima", run: () => move(block, at - 1) },
      at < blocks.length - 1 && { label: "Mover para baixo", run: () => move(block, at + 2) },
      { label: "Excluir bloco", danger: true, run: () => removeWithUndo(block) },
      ...(hasText(block) ? TYPES.slice(0, 8).filter(([type]) => type !== block.type)
        .map(([type, label]) => ({ label: `Virar ${label.toLowerCase()}`, run: () => apply(block, type) })) : []),
    ].filter(Boolean));
  }
  const place = () => (blocks.includes(current) ? current : blocks.at(-1));
  function addBlock(type) {
    const after = place();
    if (["image", "link", "divider", "embed"].includes(type)) return apply(after, type);
    if (hasText(after) && !textOf(after.runs)) return apply(after, type);
    return focus(insert(indexOf(after) + 1, { type }));
  }

  // --- Imagens e links ------------------------------------------------------------
  const picker = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  let pickAfter = null;
  picker.addEventListener("change", () => {
    addImages([...picker.files], pickAfter);
    picker.value = "";
  });
  function pickImages(block) {
    pickAfter = block;
    picker.click();
  }
  async function addImages(images, after = place()) {
    for (const file of images) {
      status.textContent = "Preparando a imagem…";
      try {
        const block = { type: "image", file: await saveImage(file) };
        const at = blocks.includes(after) ? indexOf(after) + 1 : blocks.length;
        const added = insert(at, block);
        if (hasText(after) && !textOf(after.runs)) remove(after);
        after = added;
      } catch (error) {
        status.textContent = "";
        toast(error.message);
      }
    }
    if (after && !blocks[indexOf(after) + 1]) insert(blocks.length, { type: "text" });
  }
  // Aceita "exemplo.com" além do endereço completo.
  const readUrl = (value) => {
    const url = safeUrl(value) ?? (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(value.trim()) ? safeUrl("https://" + value.trim()) : null);
    if (!url) throw new Error("Endereço inválido. Exemplo: https://site.com");
    return url;
  };
  function askCard(block, edit = false) {
    openForm({
      title: edit ? "Editar link" : "Cartão de link",
      fields: [
        { name: "url", label: "Endereço", value: edit ? block.url : "", required: true, placeholder: "https://", inputMode: "url" },
        { name: "title", label: "Nome (opcional)", value: edit ? textOf(block.runs) : "", maxLength: 200 },
      ],
      save: async ({ url, title }) => {
        const card = { type: "link", url: readUrl(url), runs: title.trim() ? [{ t: title.trim() }] : [] };
        if (edit) return change(block, card);
        const added = insert(indexOf(block) + 1, card);
        if (hasText(block) && !textOf(block.runs)) remove(block);
        if (!blocks[indexOf(added) + 1]) insert(blocks.length, { type: "text" });
      },
    });
  }
  function askLink() {
    const block = place();
    const field = fieldOf(block);
    const range = field && (selectionIn(field) ?? { from: textOf(block.runs).length, to: textOf(block.runs).length });
    if (!field) return toast("Coloque o cursor em um texto primeiro.");
    const chosen = sliceRuns(block.runs, range.from, range.to);
    const has = chosen.find((run) => run.a)?.a;
    return openForm({
      title: "Link",
      note: has ? "Deixe o endereço vazio para tirar o link." : "",
      fields: [
        { name: "url", label: "Endereço", value: has ?? "", required: !has, placeholder: "https://", inputMode: "url" },
        { name: "text", label: "Texto", value: textOf(chosen), maxLength: 500 },
      ],
      save: async ({ url, text }) => {
        const a = url.trim() ? readUrl(url) : null;
        const label = text.trim() || a || "";
        const base = chosen.length && textOf(chosen) === label ? chosen : [{ t: label }];
        const linked = base.map(({ a: old, ...run }) => (a ? { ...run, a } : run)).filter(({ t }) => t);
        change(block, { runs: [...sliceRuns(block.runs, 0, range.from), ...linked, ...sliceRuns(block.runs, range.to)] });
        setTimeout(() => focus(block, range.from + label.length));
      },
    });
  }

  // --- Digitação --------------------------------------------------------------------
  function split(block, field) {
    const { from, to } = selectionIn(field) ?? { from: Infinity, to: Infinity };
    if (LISTS.includes(block.type) && !textOf(block.runs)) return apply(block, "text");
    const rest = sliceRuns(block.runs, to);
    block.runs = sliceRuns(block.runs, 0, from);
    showRuns(field, block.runs);
    // Enter no começo de um título abre uma linha antes, sem mudar o título.
    const type = LISTS.includes(block.type) ? block.type : "text";
    const next = insert(indexOf(block) + 1, { type, runs: rest });
    return focus(next);
  }
  function backspace(block) {
    if (block.type === "image") return false;
    if (block.type !== "text") {
      change(block, { type: "text" });
      focus(block);
      return true;
    }
    const before = blocks[indexOf(block) - 1];
    if (!before) return false;
    if (hasText(before)) {
      const at = textOf(before.runs).length;
      change(before, { runs: [...before.runs, ...block.runs] });
      remove(block);
      focus(before, at);
    } else if (!textOf(block.runs) && blocks.length > 1) {
      remove(block);
      nodes.get(before.id).querySelector(".handle").focus();
    } else removeWithUndo(before);
    return true;
  }
  const lineBreak = (block, field, text = "\n") => {
    const { from, to } = selectionIn(field);
    const before = sliceRuns(block.runs, 0, from);
    const after = sliceRuns(block.runs, to);
    // Uma quebra no fim só aparece se houver outra depois dela.
    const extra = text.endsWith("\n") && !after.length && !textOf(before).endsWith("\n") ? "\n" : "";
    block.runs = [...before, { t: text + extra }, ...after];
    showRuns(field, block.runs);
    select(field, from + text.length);
    touch();
  };

  list.addEventListener("beforeinput", (event) => {
    const block = blockOf(event.target);
    const field = event.target.closest?.("[contenteditable]");
    if (!block || !field || event.isComposing) return;
    if (event.inputType === "insertParagraph") {
      event.preventDefault();
      if (menu?.slash) return;
      if (block.type === "code") lineBreak(block, field);
      else split(block, field);
    } else if (event.inputType === "insertLineBreak") {
      event.preventDefault();
      if (block.type === "code") split(block, field);
      else lineBreak(block, field);
    } else if (event.inputType === "deleteContentBackward") {
      const range = selectionIn(field);
      if (range && !range.to && backspace(block)) event.preventDefault();
    }
  });
  list.addEventListener("input", (event) => {
    const field = event.target.closest?.("[contenteditable]");
    const block = blockOf(field);
    if (!block) return;
    block.runs = readRuns(field);
    if (!block.runs.length) field.replaceChildren(); // deixa o texto de exemplo aparecer
    touch();
    const text = textOf(block.runs);
    if (menu?.slash) {
      if (!text.startsWith("/")) return closeMenu();
      menu.filter = text.slice(1);
      return drawMenu();
    }
    if (text === "/" && hasText(block) && block.type !== "code") {
      return openMenu(nodes.get(block.id), typeEntries((type) => {
        change(block, { runs: [] });
        apply(block, type);
      }), { slash: true });
    }
    if (block.type !== "text" || event.isComposing) return;
    if (text === "---") {
      change(block, { runs: [] });
      return apply(block, "divider");
    }
    const [pattern, type] = SHORTCUTS.find(([test]) => test.test(text)) ?? [];
    if (!type) return;
    const { length } = text.match(pattern)[0];
    if (selectionIn(field)?.from !== length) return; // só ao digitar o atalho
    change(block, { type, runs: sliceRuns(block.runs, length), ...(type === "todo" && { done: /x/i.test(text.slice(0, length)) }) });
    focus(block);
  });
  list.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const field = event.target.closest?.("[contenteditable]");
    const block = blockOf(field);
    if (menu?.slash && ["ArrowDown", "ArrowUp", "Enter", "Tab"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "ArrowDown") menu.active++;
      else if (event.key === "ArrowUp") menu.active--;
      else {
        const { run } = menu.shown[menu.active] ?? {};
        closeMenu();
        return run?.();
      }
      return drawMenu();
    }
    if (!block) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      return askLink();
    }
    const range = selectionIn(field);
    if (!range) return;
    // Nem todo navegador avisa `beforeinput` quando não há o que apagar.
    if (event.key === "Backspace" && !range.to && backspace(block)) return event.preventDefault();
    if (event.shiftKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    const up = event.key === "ArrowUp";
    const caret = getSelection().getRangeAt(0).getBoundingClientRect();
    const box = field.getBoundingClientRect();
    const edge = !caret.height || (up ? caret.top - box.top : box.bottom - caret.bottom) < caret.height * 0.8;
    if (!edge) return;
    const step = up ? -1 : 1;
    let at = indexOf(block) + step;
    while (blocks[at] && !fieldOf(blocks[at])) at += step;
    if (!blocks[at]) return;
    event.preventDefault();
    if (up) focusEnd(blocks[at]);
    else focus(blocks[at], Math.min(range.from, textOf(blocks[at].runs).length));
  });
  list.addEventListener("focusin", (event) => { current = blockOf(event.target) ?? current; });
  // Ao sair do bloco, os endereços digitados viram links.
  list.addEventListener("focusout", (event) => {
    const field = event.target.closest?.("[contenteditable]");
    const block = blockOf(field);
    if (menu?.slash) closeMenu();
    if (!block || block.type === "code") return;
    const runs = linkify(block.runs);
    if (JSON.stringify(runs) === JSON.stringify(block.runs)) return;
    block.runs = runs;
    showRuns(field, runs);
    touch();
  });
  list.addEventListener("click", (event) => {
    const link = event.target.closest?.("[contenteditable] a");
    if (!link || !getSelection().isCollapsed) return;
    event.preventDefault();
    const url = safeUrl(link.href);
    if (url) window.open(url, "_blank", "noopener");
  });
  list.addEventListener("paste", (event) => {
    const field = event.target.closest?.("[contenteditable]");
    const block = blockOf(field);
    if (!block) return;
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
    const images = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
    if (images.length && !text.trim()) return addImages(images, block);
    if (!text) return;
    const range = selectionIn(field);
    const url = !/\s/.test(text.trim()) && /^(https?:|mailto:)/.test(text.trim()) && safeUrl(text);
    if (url && block.type !== "code") {
      const chosen = sliceRuns(block.runs, range.from, range.to);
      const linked = chosen.length ? chosen.map((run) => ({ ...run, a: url })) : [{ t: text.trim(), a: url }];
      const at = range.from + textOf(linked).length;
      change(block, { runs: [...sliceRuns(block.runs, 0, range.from), ...linked, ...sliceRuns(block.runs, range.to)] });
      return focus(block, at);
    }
    if (block.type === "code") return lineBreak(block, field, text);
    const lines = text.split("\n").filter((line) => line.trim());
    if (lines.length < 2 || block.type === "image") return document.execCommand("insertText", false, text.replace(/\n+/g, " "));
    // Cada linha colada vira um bloco.
    const rest = sliceRuns(block.runs, range.to);
    const head = sliceRuns(block.runs, 0, range.from);
    const made = lines.map((line) => {
      const [pattern, type] = SHORTCUTS.find(([test]) => test.test(line.trim())) ?? [];
      const clean = type ? line.trim().replace(pattern, "") : line.trim();
      return { type: type ?? "text", runs: linkify([{ t: clean }]), ...(type === "todo" && { done: /^(- )?\[x/i.test(line.trim()) }) };
    });
    const [first, ...others] = made;
    change(block, head.length || block.type !== "text" ? { runs: [...head, ...first.runs] } : first);
    let last = block;
    for (const item of others) last = insert(indexOf(last) + 1, item);
    const at = textOf(last.runs).length;
    if (rest.length) change(last, { runs: [...last.runs, ...rest] });
    return focus(last, at);
  });

  // --- Arrastar -------------------------------------------------------------------------
  let dragged = null;
  let target = null;
  function mark(next) {
    nodes.forEach((node) => node.classList.remove("drop-before", "drop-after"));
    target = next;
    if (next) nodes.get(next.block.id).classList.add(next.after ? "drop-after" : "drop-before");
  }
  list.addEventListener("dragover", (event) => {
    if (!dragged && !event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    const block = blockOf(event.target);
    if (!block) return;
    const { top, height } = nodes.get(block.id).getBoundingClientRect();
    mark({ block, after: event.clientY > top + height / 2 });
  });
  list.addEventListener("dragleave", (event) => { if (!list.contains(event.relatedTarget)) mark(null); });
  list.addEventListener("drop", (event) => {
    if (!dragged && !event.dataTransfer.files.length) return;
    event.preventDefault();
    const at = target ? indexOf(target.block) + (target.after ? 1 : 0) : blocks.length;
    const images = [...event.dataTransfer.files].filter((file) => file.type.startsWith("image/"));
    mark(null);
    if (dragged) move(dragged, at);
    else if (images.length) addImages(images, blocks[at - 1]);
    else toast("Só dá para soltar imagens aqui.");
  });

  // --- Cabeçalho e barra --------------------------------------------------------------------
  let titleTimer;
  const title = h("input.project-title", {
    value: project.title, placeholder: "Sem título", maxLength: 200, "aria-label": "Nome do projeto",
    oninput: () => { clearTimeout(titleTimer); titleTimer = setTimeout(() => saveMeta({ title: title.value }), 500); },
    onkeydown: (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      if (fieldOf(blocks[0])) focusEnd(blocks[0]);
      else focus(insert(0, { type: "text" }));
    },
  });
  const emoji = h("input.project-icon", {
    value: project.icon, placeholder: "＋", maxLength: 16, "aria-label": "Emoji do projeto", title: "Emoji do projeto (no Windows: tecla Windows + ponto)",
    onfocus: () => emoji.select(), onchange: () => saveMeta({ icon: emoji.value }),
  });
  const choice = (name, label, options) => h("select", {
    "aria-label": label, onchange: (event) => tryChange("PATCH", `projects/${id}`, { [name]: event.target.value }),
  }, options.map(([value, text]) => h("option", { value, selected: value === project[name] }, text)));
  const area = choice("area", "Área", areas);
  const stage = choice("status", "Situação", Object.entries(STATUS));
  const back = h("a", { href: "" });
  const sharer = h("button", { type: "button", onclick: () => openShare(id, flush) });
  const tool = (label, content, run) => h("button", {
    type: "button", "aria-label": label, title: label, onpointerdown: (event) => event.preventDefault(), onclick: run,
  }, content);
  const format = (command) => () => {
    if (!fieldOf(place())?.contains(document.activeElement)) return toast("Selecione um texto primeiro.");
    return document.execCommand(command);
  };
  const adder = h("div.adder", tool("Adicionar bloco", [icon("plus"), "Bloco"], () => (menu ? closeMenu() : openMenu(adder, typeEntries(addBlock)))));
  const root = h("article.project",
    h("div.project-top", back, h("span.spacer"), status),
    h("div.project-head", emoji, title),
    h("div.actions.project-meta", stage, area, h("span.spacer"),
      sharer,
      h("button.danger", { type: "button", onclick: async (event) => {
        if (!event.target.dataset.sure) {
          event.target.dataset.sure = "1";
          event.target.textContent = "Excluir mesmo?";
          return;
        }
        clearTimeout(timer);
        await queue;
        updated = null; // nada mais é gravado nesta página
        if (await tryChange("DELETE", `projects/${id}`)) location.hash = `${project.area}/projetos`;
      } }, "Excluir projeto")),
    h("div.toolbar", { role: "toolbar", "aria-label": "Edição" },
      adder,
      tool("Imagem", [icon("image"), "Imagem"], () => pickImages(place())),
      tool("Negrito (Ctrl+B)", h("b", "B"), format("bold")),
      tool("Itálico (Ctrl+I)", h("i", "I"), format("italic")),
      tool("Link (Ctrl+K)", icon("link"), askLink)),
    list,
    h("button.ghost.tail", { type: "button", onclick: () => {
      const last = blocks.at(-1);
      if (hasText(last) && !textOf(last.runs)) focus(last);
      else focus(insert(blocks.length, { type: "text" }));
    } }, "Clique aqui para continuar escrevendo"),
    picker);
  root.addEventListener("keydown", (event) => {
    if (!menu) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      closeMenu();
    } else if (!menu.slash && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const buttons = [...menu.node.querySelectorAll("button")];
      const at = buttons.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1);
      buttons.at(at % buttons.length)?.focus();
    }
  });
  const outside = (event) => { if (menu && !menu.node.contains(event.target) && !event.target.closest?.(".adder, .handle")) closeMenu(); };
  document.addEventListener("pointerdown", outside);

  function showMeta(next) {
    project = next;
    if (document.activeElement !== title) title.value = next.title;
    if (document.activeElement !== emoji) emoji.value = next.icon;
    area.value = next.area;
    sharer.replaceChildren(icon("share"), next.share ? "Compartilhado" : "Compartilhar");
    stage.value = next.status;
    back.href = `#${next.area}/projetos`;
    back.replaceChildren(icon("left"), `Projetos de ${areas.find(([value]) => value === next.area)[1]}`);
  }
  async function reload() {
    try {
      const page = await request("GET", `projects/${id}`);
      // Quem começou a escrever durante a leitura continua com a sua versão.
      if (updated !== null && (dirty() || list.contains(document.activeElement))) return;
      ({ updated } = page);
      blocks = page.blocks;
      nodes.clear();
      list.replaceChildren(...blocks.map(draw));
      saved = new Map(blocks.map((block) => [block.id, JSON.stringify(block)]));
      if (!blocks.length) insert(0, { type: "text" });
    } catch (error) {
      status.textContent = error.message;
    }
  }
  showMeta(project);
  reload();

  return {
    id,
    root,
    flush,
    focusTitle: () => title.focus(),
    // Chamado a cada atualização da tela; relê se outro aparelho mudou a página.
    update(next) {
      showMeta(next);
      if (updated !== null && next.updated !== updated && !dirty() && !root.contains(document.activeElement)) reload();
    },
    async close() {
      document.removeEventListener("pointerdown", outside);
      closeMenu();
      if (titleTimer && title.value !== project.title) {
        clearTimeout(titleTimer);
        await saveMeta({ title: title.value });
      }
      if (updated !== null) await flush();
    },
  };
}
