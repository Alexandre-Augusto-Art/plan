import { icon } from "./icons.js";

// h("li.done", { onclick }, "texto", outroElemento)
export function h(spec, ...args) {
  const [tag, ...classes] = spec.split(".");
  const node = document.createElement(tag);
  if (classes.length) node.className = classes.join(" ");
  const props = args[0] && typeof args[0] === "object" && !(args[0] instanceof Node) && !Array.isArray(args[0])
    ? args.shift() : {};
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name in node && !name.includes("-")) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...args.flat(9).filter((child) => child || child === 0));
  return node;
}

let toastTimer;
export function toast(message, action) {
  const box = document.getElementById("toast");
  box.replaceChildren(h("span", message), ...(action
    ? [h("button", { type: "button", onclick: () => { box.replaceChildren(); action.run(); } }, action.label)] : []));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.replaceChildren(), 8000);
}

const parse = (date) => new Date(date + "T12:00:00");
const daysBetween = (from, to) => Math.round((parse(to) - parse(from)) / 86_400_000);
export const inDays = (from, date) => daysBetween(from, date);

export function addDays(day, count) {
  const date = parse(day);
  date.setDate(date.getDate() + count);
  return date.toLocaleDateString("sv");
}

export function pageHeader(iconName, title, subtitle, action) {
  return h("header.page",
    h("button.ghost.only-small", { type: "button", "data-menu": "", "aria-label": "Abrir menu" }, icon("menu")),
    h("span.badge.large", icon(iconName)),
    h("div", h("h1", title), subtitle && h("p.muted", subtitle)),
    action && h("button.primary", { type: "button", disabled: action.disabled, onclick: action.run }, icon("plus"), action.label));
}

export const cardTitle = (iconName, title, href) => h("div.card-title", icon(iconName), h("h2", title),
  href && h("a", { href, "aria-label": `Abrir: ${title}` }, icon("right")));

export const emptyState = (iconName, title, text) => h("div.blank", icon(iconName), h("strong", title), h("p", text));

export function formatDate(date, today) {
  const diff = daysBetween(today, date);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Amanhã";
  if (diff === -1) return "Ontem";
  return parse(date).toLocaleDateString("pt-BR", {
    weekday: diff > 0 && diff < 7 ? "long" : undefined,
    day: "numeric",
    month: "short",
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
  });
}

export const money = (cents) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Janela de formulário. `fields`: [{ name, label, type, options, value, ... }]
export function openForm({ title, note, fields, save, remove }) {
  const dialog = document.querySelector("dialog");
  const error = h("p.error", { role: "alert" });
  const inputs = fields.map(({ name, label, options, type = "text", value, ...props }) => {
    const input = options
      ? h("select", { name }, options.map(([v, text]) => h("option", { value: v }, text)))
      : h(type === "textarea" ? "textarea" : "input", type === "textarea" ? { name, rows: 3 } : { name, type, ...props });
    input.value = value ?? "";
    return { name, input, node: h("label", h("span", label), input) };
  });
  const submit = async (action) => {
    error.textContent = "";
    try {
      await action();
      dialog.close();
    } catch (problem) {
      error.textContent = problem.message;
    }
  };
  const form = h("form", {
    onsubmit: (event) => {
      event.preventDefault();
      submit(() => save(Object.fromEntries(inputs.map(({ name, input }) => [name, input.value]))));
    },
  },
  h("h2", title),
  note && h("p.muted", note),
  inputs.map(({ node }) => node),
  error,
  h("div.actions",
    remove && h("button.danger", {
      type: "button",
      onclick: (event) => {
        if (event.target.dataset.sure) submit(remove);
        else {
          event.target.dataset.sure = "1";
          event.target.textContent = "Excluir mesmo?";
        }
      },
    }, "Excluir"),
    h("span.spacer"),
    h("button", { type: "button", onclick: () => dialog.close() }, "Cancelar"),
    h("button.primary", { type: "submit" }, "Salvar")));
  dialog.replaceChildren(form);
  dialog.setAttribute("aria-label", title);
  dialog.showModal();
  inputs[0].input.focus();
}
