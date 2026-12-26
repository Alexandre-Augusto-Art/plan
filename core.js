// Regras do Plan, iguais no computador e no celular. Cada dado é um registro
// { t, v }: `t` é a hora da última mudança e `v` o conteúdo (nulo = excluído).
// Ao sincronizar, vale em cada registro a mudança mais recente.
import { UNITS, addDays, isDate, localToday, nextDue } from "./recurrence.js";

export const AREAS = ["study", "work", "home", "social"];
const LOG_MAX = 30; // quantas conclusões de uma tarefa dá para desfazer

export class InputError extends Error {}

const text = (max, required) => (v) => {
  if (typeof v !== "string") throw new InputError("Texto inválido.");
  const clean = v.trim();
  if (required && !clean) throw new InputError("Preencha o nome.");
  if (clean.length > max) throw new InputError(`Use no máximo ${max} caracteres.`);
  return clean;
};
const oneOf = (list) => (v) => {
  if (!list.includes(v)) throw new InputError("Opção inválida.");
  return v;
};
const number = (min, max, integer) => (v) => {
  if (typeof v !== "number" || !(v >= min && v <= max) || (integer && !Number.isInteger(v))) {
    throw new InputError(`Use um número entre ${min} e ${max}.`);
  }
  return v;
};
const optional = (check) => (v) => (v === null || v === "" ? null : check(v));
const date = (v) => {
  if (!isDate(v)) throw new InputError("Data inválida.");
  return v;
};
const time = (v) => {
  if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new InputError("Horário inválido.");
  return v;
};

const TASK_FIELDS = {
  title: text(200, true),
  area: oneOf(AREAS),
  notes: text(5000),
  due: optional(date),
  repeat_unit: optional(oneOf(UNITS)),
  repeat_every: number(1, 365, true),
};
const NEW_TASK = { title: "", area: null, notes: "", due: null, repeat_unit: null, repeat_every: 1 };
const ITEM_FIELDS = {
  name: text(200, true),
  notes: text(5000),
  priority: oneOf([1, 2, 3]),
  quantity: number(0, 1e6),
  price_cents: optional(number(0, 1e10, true)),
  expires: optional(date),
  status: oneOf(["buy", "have"]),
};
const NEW_ITEM = { name: "", notes: "", priority: 2, quantity: 1, price_cents: null, expires: null, status: "buy" };

function clean(fields, input) {
  if (!input || typeof input !== "object") throw new InputError("Dados inválidos.");
  const out = {};
  for (const [name, check] of Object.entries(fields)) {
    if (input[name] !== undefined) out[name] = check(input[name]);
  }
  return out;
}
export const cleanItem = (input) => clean(ITEM_FIELDS, { ...NEW_ITEM, ...input });

// Formulário de evento -> início e fim completos. Sem horário de início, dura o
// dia todo; o fim de um evento de dia todo é o dia seguinte ao último.
export function cleanEvent(input) {
  const { title, date: first, start, endDate, end, location, notes } = input ?? {};
  const event = { title: text(200, true)(title ?? ""), location: text(500)(location ?? ""), notes: text(5000)(notes ?? "") };
  date(first);
  const last = endDate || first;
  if (!isDate(last)) throw new InputError("Data final inválida.");
  if (last < first) throw new InputError("A data final é anterior ao início.");
  if (!start) {
    if (end) throw new InputError("Preencha também o horário de início.");
    return { ...event, allDay: true, start: first, end: addDays(last, 1) };
  }
  time(start);
  let finish;
  if (end) finish = `${last}T${time(end)}:00`;
  else { // sem fim: dura uma hora
    const hour = Number(start.slice(0, 2)) + 1;
    finish = hour < 24 ? `${last}T${String(hour).padStart(2, "0")}${start.slice(2)}:00` : `${addDays(last, 1)}T00${start.slice(2)}:00`;
  }
  const begin = `${first}T${start}:00`;
  if (finish <= begin) throw new InputError("O fim precisa ser depois do início.");
  return { ...event, allDay: false, start: begin, end: finish };
}

// Tarefa que se repete precisa de data; `start` é a âncora da repetição.
function withStart(task, before, today) {
  if (task.repeat_unit && !task.due) task.due = today;
  if (["due", "repeat_unit", "repeat_every"].some((name) => task[name] !== before?.[name])) task.start = task.due;
  return task;
}

// --- Projetos: páginas feitas de blocos ----------------------------------
// Cada bloco é um registro próprio, para que mudanças feitas em aparelhos
// diferentes na mesma página se juntem em vez de uma apagar a outra.
export const STATUS = { idea: "Ideia", active: "Em andamento", paused: "Pausado", done: "Concluído" };
export const BLOCKS = ["text", "h1", "h2", "bullet", "number", "todo", "quote", "code", "divider", "image", "link", "embed"];
const PROJECT_FIELDS = { title: text(200), area: oneOf(AREAS), icon: text(16), status: oneOf(Object.keys(STATUS)), cover: (v) => (v === null ? null : fileId(v)) };
const TEXT_MAX = 20_000;
export const CODE_MAX = 100_000;
export const FILE_MAX = 900_000;

export function safeUrl(value) {
  try {
    const url = new URL(String(value).trim());
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
const fileId = (v) => {
  if (typeof v !== "string" || !/^[\w-]{8,60}$/.test(v)) throw new InputError("Imagem inválida.");
  return v;
};
export function checkFile(id, bytes) {
  fileId(id);
  const starts = (at, ...codes) => codes.every((code, i) => bytes[at + i] === code);
  const image = starts(0, 0xff, 0xd8, 0xff) || (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50));
  if (!image) throw new InputError("Formato de imagem não aceito.");
  if (bytes.length > FILE_MAX) throw new InputError("Imagem grande demais.");
}

// Texto com formatação: trechos { t, b, i, a }, com negrito, itálico e link.
function cleanRuns(runs) {
  if (!Array.isArray(runs)) throw new InputError("Texto inválido.");
  let size = 0;
  return runs.map((run) => {
    if (typeof run?.t !== "string") throw new InputError("Texto inválido.");
    size += run.t.length;
    if (size > TEXT_MAX) throw new InputError("Este bloco está grande demais. Divida o texto em mais blocos.");
    const link = run.a && safeUrl(run.a);
    return { t: run.t, ...(run.b && { b: 1 }), ...(run.i && { i: 1 }), ...(link && { a: link }) };
  });
}
// Últimos valores dos controles de um bloco interativo: { id: texto ou marcado }.
function cleanValues(values) {
  if (!values || typeof values !== "object" || Array.isArray(values)) throw new InputError("Valores inválidos.");
  return Object.fromEntries(Object.entries(values).slice(0, 300)
    .filter(([name, value]) => name.length <= 100 && (typeof value === "boolean" || (typeof value === "string" && value.length <= 5000))));
}
function cleanBlock(input, project) {
  const type = oneOf(BLOCKS)(input?.type);
  if (!Number.isFinite(input.pos)) throw new InputError("Posição inválida.");
  const block = { project, type, pos: input.pos, runs: cleanRuns(input.runs ?? []) };
  if (type === "todo") block.done = input.done === true;
  if (type === "image") block.file = fileId(input.file);
  if (type === "embed") {
    if (typeof input.code !== "string" || input.code.length > CODE_MAX) throw new InputError("O código deste bloco está grande demais.");
    block.code = input.code;
    block.values = cleanValues(input.values ?? {});
  }
  if (type === "link") {
    block.url = safeUrl(input.url);
    if (!block.url) throw new InputError("Endereço inválido. Ele começa com https://");
  }
  return block;
}
const byPosition = (a, b) => a.pos - b.pos || (a.id < b.id ? -1 : 1);
const plain = (block) => block.runs.map((run) => run.t).join("").trim();

const newId = () => `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
export const isNewer = (a, b) => !b || a.t > b.t || (a.t === b.t && JSON.stringify(a.v) > JSON.stringify(b.v));

// Compartilhamento: registro próprio, para que mudar o projeto em outro aparelho
// nunca religue um link desligado. `old` lista os links cujos arquivos devem sair do GitHub.
const NO_SHARE = { id: null, key: null, old: [] };
function newShare(old) {
  const [id, key] = [16, 32].map((size) => crypto.getRandomValues(new Uint8Array(size)));
  return {
    id: [...id].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
    key: btoa(String.fromCharCode(...key)).replaceAll("+", "-").replaceAll("/", "_").replace("=", ""),
    old,
  };
}
// O que vai para cada link: só o conteúdo da página.
export function sharesIn(records) {
  const entries = Object.entries(records);
  return entries.filter(([key, { v }]) => key.startsWith("share:") && v).map(([key, { v: share }]) => {
    const project = key.slice(6);
    const { t, v } = records["project:" + project] ?? {};
    if (!share.id || !v) return { project, old: [...share.old, ...(share.id ? [share.id] : [])] };
    const parts = entries.filter(([name, record]) => name.startsWith("block:") && record.v?.project === project);
    return {
      project, ...share,
      updated: Math.max(t, ...parts.map(([, record]) => record.t)),
      page: {
        title: v.title, icon: v.icon, area: v.area,
        blocks: parts.filter(([, record]) => !record.v.gone)
          .map(([name, record]) => ({ id: name.slice(6), ...record.v, project: undefined })).sort(byPosition),
      },
    };
  });
}

// `records`: Map de chave -> { t, v }. `save` recebe [[chave, registro]] e grava.
export function createCore({ records, save, today = localToday, now = Date.now }) {
  const commit = (list) => {
    save(list);
    for (const [key, record] of list) records.set(key, record);
  };
  // Sempre depois da versão anterior, mesmo com o relógio atrasado.
  const next = (key, v) => [key, { t: Math.max(now(), (records.get(key)?.t ?? 0) + 1), v }];
  const put = (key, v) => commit([next(key, v)]);
  const get = (key) => {
    const value = records.get(key)?.v;
    if (!value) throw new InputError("Este registro não existe mais.");
    return structuredClone(value);
  };
  const remove = (key) => { if (records.get(key)?.v) put(key, null); };
  const list = (kind) => [...records]
    .filter(([key, { v }]) => v !== null && !v.gone && key.startsWith(kind + ":"))
    .map(([key, { v }]) => ({ id: key.slice(kind.length + 1), ...v }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  const blocksOf = (id) => list("block").filter((block) => block.project === id).sort(byPosition);

  const shareOf = (id) => records.get("share:" + id)?.v ?? NO_SHARE;
  // Resumo para os cartões. `updated` muda quando qualquer parte da página muda.
  function projects() {
    const pages = new Map(list("project").map((project) => [project.id, { ...project, updated: records.get("project:" + project.id).t, blocks: [] }]));
    for (const [key, { t, v }] of records) {
      if (!key.startsWith("block:")) continue;
      // O bloco excluído guarda a página, para que a exclusão também conte como mudança.
      const page = pages.get(v?.project);
      if (!page) continue;
      page.updated = Math.max(page.updated, t);
      if (!v.gone) page.blocks.push({ id: key.slice(6), ...v });
    }
    return [...pages.values()].map(({ blocks, ...page }) => {
      blocks.sort(byPosition);
      const todos = blocks.filter((block) => block.type === "todo");
      return {
        ...page,
        share: shareOf(page.id).id ? { id: shareOf(page.id).id, key: shareOf(page.id).key } : null,
        cover: page.cover ?? blocks.find((block) => block.type === "image")?.file ?? null,
        excerpt: (blocks.filter((block) => block.type === "text").map(plain).find(Boolean) ?? blocks.map(plain).find(Boolean) ?? "").slice(0, 160),
        todos: todos.length,
        done: todos.filter((block) => block.done).length,
      };
    }).sort((a, b) => b.updated - a.updated);
  }
  const updated = (id) => projects().find((project) => project.id === id)?.updated;

  return {
    state: () => ({
      today: today(),
      tasks: list("task").map(({ log, ...task }) => task)
        .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999")),
      items: list("item"),
      events: list("event"),
      projects: projects(),
      checks: list("check").map(({ id }) => id),
    }),

    addTask(input) {
      const id = newId();
      put("task:" + id, { ...withStart(clean(TASK_FIELDS, { ...NEW_TASK, ...input }), null, today()), done_on: null, log: [] });
      return id;
    },
    editTask(id, input) {
      const before = get("task:" + id);
      put("task:" + id, withStart({ ...before, ...clean(TASK_FIELDS, input) }, before, today()));
    },
    deleteTask: (id) => remove("task:" + id),
    completeTask(id) {
      const task = get("task:" + id);
      if (task.done_on) return { due: null };
      const day = today();
      task.log = [...task.log, { due: task.due, done_on: day }].slice(-LOG_MAX);
      if (task.repeat_unit) {
        task.due = nextDue(task.start, task.repeat_unit, task.repeat_every, task.due > day ? task.due : day);
      } else task.done_on = day;
      put("task:" + id, task);
      return { due: task.done_on ? null : task.due };
    },
    undoTask(id) {
      const task = get("task:" + id);
      const last = task.log.pop();
      if (!last) throw new InputError("Não há o que desfazer.");
      put("task:" + id, { ...task, due: last.due, done_on: null });
    },

    addItem(input) {
      const id = newId();
      put("item:" + id, cleanItem(input));
      return id;
    },
    editItem: (id, input) => put("item:" + id, { ...get("item:" + id), ...clean(ITEM_FIELDS, input) }),
    deleteItem: (id) => remove("item:" + id),

    addEvent(input) {
      const id = newId();
      put("event:" + id, cleanEvent(input));
      return id;
    },
    editEvent(id, input) {
      get("event:" + id);
      put("event:" + id, cleanEvent(input));
    },
    deleteEvent: (id) => remove("event:" + id),

    addProject(input) {
      const id = newId();
      commit([
        next("project:" + id, clean(PROJECT_FIELDS, { title: "", area: null, icon: "", status: "active", ...input })),
        next("block:" + newId(), cleanBlock({ type: "text", pos: 1 }, id)),
      ]);
      return id;
    },
    editProject(id, input) {
      put("project:" + id, { ...get("project:" + id), ...clean(PROJECT_FIELDS, input) });
      return { updated: updated(id) };
    },
    share(id) {
      get("project:" + id);
      if (!shareOf(id).id) put("share:" + id, newShare(shareOf(id).old));
    },
    unshare(id) {
      const { id: link, old } = shareOf(id);
      if (link) put("share:" + id, { ...NO_SHARE, old: [...old, link] });
    },
    deleteProject(id) {
      get("project:" + id);
      this.unshare(id);
      commit([next("project:" + id, null), ...blocksOf(id).map((block) => next("block:" + block.id, { project: id, gone: true }))]);
    },
    project: (id) => ({ id, ...get("project:" + id), updated: updated(id), blocks: blocksOf(id).map(({ project, ...block }) => block) }),
    // Grava só os blocos que mudaram.
    saveBlocks(id, { save: changed = [], remove: removed = [] }) {
      get("project:" + id);
      if (!Array.isArray(changed) || !Array.isArray(removed)) throw new InputError("Dados inválidos.");
      const key = (blockId) => {
        if (typeof blockId !== "string" || !/^[\w-]{4,60}$/.test(blockId)) throw new InputError("Bloco inválido.");
        const owner = records.get("block:" + blockId)?.v?.project;
        if (owner && owner !== id) throw new InputError("Bloco de outro projeto.");
        return "block:" + blockId;
      };
      commit([
        ...changed.map((block) => next(key(block?.id), cleanBlock(block, id))),
        ...removed.map((blockId) => next(key(blockId), { project: id, gone: true })),
      ]);
      return { updated: updated(id) };
    },

    setCheck(key, done) {
      const name = "check:" + text(500, true)(key);
      if (done) {
        if (!records.get(name)?.v) put(name, true);
      } else remove(name);
    },

    // Textos do plano: o computador publica, o celular só lê.
    content: () => records.get("content:plan")?.v ?? null,
    contentTime: () => records.get("content:plan")?.t ?? 0,
    setContent(content) {
      if (JSON.stringify(content) !== JSON.stringify(records.get("content:plan")?.v)) put("content:plan", content);
    },

    // Junta os registros de outro aparelho. Diz se algo mudou aqui e devolve tudo.
    merge(remote) {
      const incoming = Object.entries(remote).filter(([key, record]) => isNewer(record, records.get(key)));
      if (incoming.length) commit(incoming);
      return { changed: incoming.length > 0, records: Object.fromEntries(records) };
    },
  };
}

// Pedidos da tela. Devolve nulo quando o caminho não existe.
export function coreRoute(core, method, path, body) {
  const [, resource, id, action] = path.match(/^(\w+)(?:\/([\w-]+))?(?:\/(\w+))?$/) ?? [];
  switch (`${method} ${resource}${id ? "/id" : ""}${action ? "/" + action : ""}`) {
    case "POST tasks": return { id: core.addTask(body) };
    case "PATCH tasks/id": core.editTask(id, body); return {};
    case "DELETE tasks/id": core.deleteTask(id); return {};
    case "POST tasks/id/complete": return core.completeTask(id);
    case "POST tasks/id/undo": core.undoTask(id); return {};
    case "POST items": return { id: core.addItem(body) };
    case "PATCH items/id": core.editItem(id, body); return {};
    case "DELETE items/id": core.deleteItem(id); return {};
    case "POST entries": return { id: core.addEvent(body) };
    case "PATCH entries/id": core.editEvent(id, body); return {};
    case "DELETE entries/id": core.deleteEvent(id); return {};
    case "POST projects": return { id: core.addProject(body) };
    case "GET projects/id": return core.project(id);
    case "PATCH projects/id": return core.editProject(id, body);
    case "DELETE projects/id": core.deleteProject(id); return {};
    case "POST projects/id/share": core.share(id); return {};
    case "DELETE projects/id/share": core.unshare(id); return {};
    case "PUT projects/id/blocks": return core.saveBlocks(id, body);
    case "PUT checks": core.setCheck(body.key, body.done === true); return {};
    default: return null;
  }
}
