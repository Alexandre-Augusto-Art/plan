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

const newId = () => `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
export const isNewer = (a, b) => !b || a.t > b.t || (a.t === b.t && JSON.stringify(a.v) > JSON.stringify(b.v));

// `records`: Map de chave -> { t, v }. `save` recebe [[chave, registro]] e grava.
export function createCore({ records, save, today = localToday, now = Date.now }) {
  const commit = (list) => {
    save(list);
    for (const [key, record] of list) records.set(key, record);
  };
  // Sempre depois da versão anterior, mesmo com o relógio atrasado.
  const put = (key, v) => commit([[key, { t: Math.max(now(), (records.get(key)?.t ?? 0) + 1), v }]]);
  const get = (key) => {
    const value = records.get(key)?.v;
    if (!value) throw new InputError("Este registro não existe mais.");
    return structuredClone(value);
  };
  const remove = (key) => { if (records.get(key)?.v) put(key, null); };
  const list = (kind) => [...records]
    .filter(([key, { v }]) => v !== null && key.startsWith(kind + ":"))
    .map(([key, { v }]) => ({ id: key.slice(kind.length + 1), ...v }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  return {
    state: () => ({
      today: today(),
      tasks: list("task").map(({ log, ...task }) => task)
        .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999")),
      items: list("item"),
      events: list("event"),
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
    case "PUT checks": core.setCheck(body.key, body.done === true); return {};
    default: return null;
  }
}
