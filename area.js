import { state, tryChange } from "./state.js";
import { icon } from "./icons.js";
import { emptyState, h, pageHeader } from "./ui.js";
import { editTask, taskList } from "./tasks.js";
import { toBuy } from "./items.js";
import { newProject, projectCard, projectsOf } from "./projects.js";

const itemKey = (tab, section, item) => `${tab.id}/${section.title}/${item.label ?? item}`;
const itemsOf = (section) => section.items ?? section.phases.flatMap((phase) => phase.items);

// Progresso dos checklists de uma área e o primeiro item ainda não feito.
export function progress(tab) {
  const all = tab.sections.filter((section) => section.check && !section.shop)
    .flatMap((section) => itemsOf(section).map((item) => ({ section, item, key: itemKey(tab, section, item) })));
  const pending = all.filter(({ key }) => !state.checks.includes(key));
  return { total: all.length, done: all.length - pending.length, next: pending[0] };
}

function planItem(tab, section, item) {
  const { label, text, url } = typeof item === "string" ? { text: item } : item;
  const key = itemKey(tab, section, item);
  return h("li",
    section.check && h("input", {
      type: "checkbox", checked: state.checks.includes(key), "data-key": key, "aria-label": label ?? text,
      onchange: (event) => tryChange("PUT", "checks", { key, done: event.target.checked }),
    }),
    h("span",
      label && (url ? h("a", { href: url, target: "_blank", rel: "noopener" }, label) : h("strong", label)),
      text && (label ? `: ${text}` : text)));
}

function planSection(tab, section) {
  if (section.shop) {
    const count = toBuy().length;
    return h("section.card", h("h2", section.title),
      h("p", count ? `${count} itens para comprar. ` : "Nada para comprar. ", h("a", { href: "#compras" }, "Abrir Compras")));
  }
  const list = (items) => h(`${section.ordered ? "ol" : "ul"}${section.check ? ".check" : ""}`,
    items.map((item) => planItem(tab, section, item)));
  const all = itemsOf(section);
  const done = all.filter((item) => state.checks.includes(itemKey(tab, section, item))).length;
  return h(`section.card${section.phases ? ".wide" : ""}${section.warn ? ".warn" : ""}`,
    h("div.head", h("h2", section.title), section.check && h("span.muted", `${done} de ${all.length}`)),
    section.text && h("p", section.text),
    section.items && list(section.items),
    section.phases && h("ol.phases", section.phases.map((phase) =>
      h("li", h("span.muted", phase.when), h("h3", phase.title), list(phase.items)))));
}

// Sub abas de uma área: o plano e os projetos dela.
function subtabs(tab, current) {
  const link = (id, label, count) => h("a", {
    href: `#${tab.id}${id && "/" + id}`, "data-key": `sub-${id}`, "aria-current": id === current && "page",
  }, label, count > 0 && h("span.muted", String(count)));
  return h("nav.subtabs", { "aria-label": `Partes de ${tab.label}` }, link("", "Plano"), link("projetos", "Projetos", projectsOf(tab.id).length + (tab.projects ?? []).length));
}

const planProject = ({ title, when, text, url, link }) => h("section.card",
  when && h("p.muted", when),
  h("h2", title),
  text && h("p", text),
  url && h("a.button", { href: url, target: "_blank", rel: "noopener" }, link ?? "Abrir projeto", icon("right")));

export function areaView(tab, sub = "") {
  if (sub === "projetos") {
    const fixed = tab.projects ?? []; // os que vêm dos textos do plano
    const own = projectsOf(tab.id);
    return [
      pageHeader(tab.id, tab.label, tab.intro, { label: "Novo projeto", run: () => newProject(tab.id) }),
      subtabs(tab, "projetos"),
      own.length + fixed.length
        ? h("div.grid", own.map(projectCard), fixed.map(planProject))
        : h("section.card", emptyState(tab.id, "Nenhum projeto ainda", "Crie uma página com textos, listas, links e imagens.")),
    ];
  }
  const tasks = state.tasks.filter((task) => task.area === tab.id && !task.done_on);
  return [
    pageHeader(tab.id, tab.label, tab.intro, { label: "Nova tarefa", run: () => editTask({ area: tab.id }) }),
    subtabs(tab, ""),
    tasks.length > 0 && h("section.card", h("h2", "Tarefas"), taskList(tasks, { showArea: false })),
    h("div.grid", tab.sections.map((section) => planSection(tab, section))),
  ];
}
