import { state } from "./state.js";
import { cardTitle, emptyState, h, inDays, money, pageHeader } from "./ui.js";
import { icon } from "./icons.js";
import { editTask, taskList } from "./tasks.js";
import { EXPIRY_ALERT_DAYS, expiring, itemList, toBuy, total } from "./items.js";
import { progress } from "./area.js";
import { agendaCalendar, todayEvents } from "./agenda.js";

export function todayView() {
  const open = state.tasks.filter((task) => !task.done_on && task.due);
  const now = open.filter((task) => task.due <= state.today);
  const soon = open.filter((task) => task.due > state.today && inDays(state.today, task.due) <= 7);
  const urgent = toBuy().filter((item) => item.priority === 1);
  const old = expiring();
  const date = new Date(state.today + "T12:00:00");
  const say = (options) => date.toLocaleDateString("pt-BR", options);

  return [
    pageHeader("dashboard", "Hoje", "Tudo o que precisa da sua atenção.", { label: "Nova tarefa", run: () => editTask({ due: state.today }) }),
    h("div.board",
      h("div.column",
        h("section.date",
          h("span.number", String(date.getDate())),
          h("span", h("strong", say({ weekday: "long" })), h("span", say({ month: "long", year: "numeric" })))),
        h("section.card.clock", h("span", "Agora"), h("span", { "data-clock": "" })),
        h("section.card", cardTitle("tasks", "Para fazer", "#tarefas"),
          now.length ? taskList(now) : emptyState("tasks", "Nada pendente", "Você está em dia com as tarefas de hoje.")),
        soon.length > 0 && h("section.card", cardTitle("soon", "Próximos 7 dias", "#tarefas"), taskList(soon))),
      h("div.column",
        h("section.card", cardTitle("calendar", "Calendário", "#agenda"), agendaCalendar()),
        old.length > 0 && h("section.card", cardTitle("expiry", `Vence em até ${EXPIRY_ALERT_DAYS} dias`, "#compras"), itemList(old)),
        h("section.card", cardTitle("cart", "Compras urgentes", "#compras"),
          urgent.length ? h("ul.tiles", urgent.slice(0, 4).map((item) =>
            h("li", h("a.tile", { href: "#compras" }, h("span.badge", icon("cart")), h("span", h("strong", item.name), h("small", item.notes)), icon("right")))))
            : emptyState("cart", "Nada urgente", "Sua lista de compras está sob controle."),
          urgent.length > 4 && h("p.muted", `E mais ${urgent.length - 4}.`),
          total(urgent) > 0 && h("p.muted", `Estimativa: ${money(total(urgent))}`))),
      h("div.column",
        todayEvents(),
        h("section.card", cardTitle("study", "Áreas da vida"),
          h("ul.tiles", CONTENT.map((tab) => {
            const { total: count, done, next } = progress(tab);
            return h("li", { "data-area": tab.id }, h("a.tile", { href: "#" + tab.id },
              h("span.badge", icon(tab.id)),
              h("span",
                h("span.head", h("strong", tab.label), count > 0 && h("small", `${done} de ${count}`)),
                count > 0 && h("progress", { max: count, value: done, "aria-label": `Progresso de ${tab.label}` }),
                h("small", next ? `Próximo: ${next.item.label ?? next.item}` : count ? "Tudo feito nesta área." : tab.intro)),
              icon("right")));
          }))))),
  ];
}
