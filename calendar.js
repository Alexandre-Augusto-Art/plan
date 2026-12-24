import { icon } from "./icons.js";
import { rerender, state } from "./state.js";
import { addDays, h } from "./ui.js";

let shown = null; // "AAAA-MM" em exibição; nulo = mês atual

const shift = (month, count) => {
  const [year, index] = month.split("-").map(Number);
  return new Date(year, index - 1 + count, 1, 12).toLocaleDateString("sv").slice(0, 7);
};

export function monthRange() {
  const first = `${shown ?? state.today.slice(0, 7)}-01`;
  const from = addDays(first, -new Date(first + "T12:00:00").getDay());
  return { from, to: addDays(from, 41) };
}

// `colorsOn(dia)` devolve as cores dos pontos; `pick(dia)` é chamado no clique.
export function miniCalendar(colorsOn, pick, selected = []) {
  const month = shown ?? state.today.slice(0, 7);
  const { from } = monthRange();
  const go = (count) => () => { shown = shift(month, count); rerender(); };
  const title = new Date(month + "-01T12:00:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return h("div.month",
    h("div.head", h("h3", title), h("span",
      h("button.ghost", { type: "button", "data-key": "month-prev", "aria-label": "Mês anterior", onclick: go(-1) }, icon("left")),
      h("button.ghost", { type: "button", "data-key": "month-next", "aria-label": "Próximo mês", onclick: go(1) }, icon("right")))),
    h("div.days",
      ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"].map((name) => h("span.weekday", name)),
      Array.from({ length: 42 }, (_, i) => addDays(from, i)).map((day) => {
        const colors = colorsOn(day);
        const classes = [!day.startsWith(month) && "other", day === state.today && "today", selected.includes(day) && "selected"].filter(Boolean);
        return h(["button", "day", ...classes].join("."), {
          type: "button", "data-key": "day-" + day, onclick: () => pick(day),
          "aria-label": new Date(day + "T12:00:00").toLocaleDateString("pt-BR", { day: "numeric", month: "long" })
            + (colors.length ? `, ${colors.length} ${colors.length === 1 ? "item" : "itens"}` : ""),
          "aria-current": day === state.today && "date",
        }, h("span", String(Number(day.slice(8)))),
        h("span.dots", colors.slice(0, 3).map((color) => h("i", { style: `background: ${color}` }))));
      })));
}
