import { icon } from "./icons.js";
import { onState, refresh, request, state } from "./state.js";
import { h } from "./ui.js";
import { agendaView } from "./agenda.js";
import { areaView } from "./area.js";
import { itemsView } from "./items.js";
import { leaveProject, projectView } from "./projects.js";
import { syncView } from "./sync.js";
import { tasksView } from "./tasks.js";
import { todayView } from "./today.js";

const groups = [
  [null, [{ id: "hoje", label: "Hoje", icon: "dashboard", view: todayView }]],
  ["Organização", [
    { id: "tarefas", label: "Tarefas", icon: "tasks", view: tasksView },
    { id: "agenda", label: "Agenda", icon: "calendar", view: agendaView },
    { id: "compras", label: "Compras", icon: "cart", view: itemsView },
  ]],
  ["Áreas da vida", CONTENT.map((tab) => ({
    id: tab.id, label: tab.label, icon: tab.id, area: tab.id, view: (sub) => areaView(tab, sub),
  }))],
];
const syncPage = { id: "sincronizar", label: "Sincronizar", icon: "sync", view: syncView };
const pages = [...groups.flatMap(([, list]) => list), syncPage];
const main = document.querySelector("main");
const sidebar = document.getElementById("sidebar");
const root = document.documentElement;

const themeButton = h("button.side-link", { type: "button", onclick: () => {
  const light = root.dataset.theme !== "light";
  if (light) root.dataset.theme = "light";
  else delete root.dataset.theme;
  try { localStorage.setItem("plan-theme", light ? "light" : "dark"); } catch { /* vale só até fechar */ }
  paintTheme();
} });
function paintTheme() {
  const light = root.dataset.theme === "light";
  themeButton.replaceChildren(icon(light ? "moon" : "sun"), light ? "Usar tema escuro" : "Usar tema claro");
}
paintTheme();

sidebar.append(
  h("div.brand", icon("dashboard"), h("span", "Plan", h("i", "."))),
  h("nav", { "aria-label": "Seções" }, groups.map(([name, list]) => h("div.group",
    name && h("p", name),
    list.map((page) => h("a.side-link", { href: "#" + page.id }, icon(page.icon), page.label)))),
    h("div.group", h("a.side-link", { href: "#" + syncPage.id }, icon(syncPage.icon), syncPage.label))),
  themeButton,
);
const links = [...sidebar.querySelectorAll("nav a")];

// Em telas pequenas o menu abre por cima da página.
const setMenu = (open) => {
  document.body.classList.toggle("menu-open", open);
  main.inert = open;
  if (open) sidebar.querySelector("[aria-current]").focus();
};
const isOpen = () => document.body.classList.contains("menu-open");
document.getElementById("shade").addEventListener("click", () => setMenu(false));
main.addEventListener("click", (event) => { if (event.target.closest("[data-menu]")) setMenu(true); });
sidebar.addEventListener("click", (event) => { if (event.target.closest("nav a")) setMenu(false); });
addEventListener("keydown", (event) => { if (event.key === "Escape" && isOpen()) setMenu(false); });
matchMedia("(min-width: 900px)").addEventListener("change", () => setMenu(false));

function render() {
  const [pageId, sub] = location.hash.slice(1).split("/"); // #home/projetos
  let page = pages.find(({ id }) => id === pageId) ?? pages[0];
  if (pageId === "projeto") {
    const project = state.projects.find(({ id }) => id === sub);
    page = { id: project?.area, area: project?.area, label: project?.title || "Projeto", view: () => projectView(project) };
  } else leaveProject();
  // A tela é refeita a cada mudança; foco e seções abertas são mantidos.
  const focused = document.activeElement?.dataset?.key;
  const opened = [...main.querySelectorAll("details[open]")].map((node) => node.dataset.key);
  if (page.area) main.dataset.area = page.area;
  else delete main.dataset.area;
  document.title = `${page.label} · Plan`;
  for (const link of links) {
    if (link.hash === "#" + page.id) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const content = page.view(sub).flat(9).filter(Boolean);
  // A página de um projeto continua a mesma, para não perder o cursor.
  if (content.length === 1 && content[0] === main.firstChild) return;
  main.replaceChildren(...content);
  tick();
  main.querySelectorAll("details").forEach((node) => { node.open = opened.includes(node.dataset.key); });
  if (focused) main.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

function tick() {
  const clock = main.querySelector("[data-clock]");
  if (!clock) return;
  const [hours, minutes, seconds] = new Date().toLocaleTimeString("pt-BR").split(":");
  clock.replaceChildren(`${hours}:${minutes}`, h("small", seconds));
}
setInterval(tick, 1000);

async function load(options) {
  try {
    await refresh(options);
  } catch (error) {
    if (!state) main.replaceChildren(h("p", error.message));
  }
}

onState(render);
addEventListener("hashchange", () => {
  if (!state) return;
  render();
  scrollTo(0, 0);
});
// Ao voltar para a aba ou virar o dia, atualiza a data e os dados.
const idle = () => !document.hidden && !document.querySelector("dialog").open
  && !document.querySelector(".block-menu")
  && !document.activeElement?.matches("main :is(input:not([type=checkbox]), select, [contenteditable])");
const update = () => { if (idle()) return load({ onlyIfChanged: true }); };
async function wake() {
  await update();
  if (document.hidden || !state?.sync.connected) return;
  await request("POST", "sync").catch(() => {});
  await update();
}
document.addEventListener("visibilitychange", wake);
setInterval(update, 15_000);
load().then(wake);
