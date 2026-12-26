import { STATUS } from "./core.js";
import { createEditor } from "./editor.js";
import { icon } from "./icons.js";
import { image } from "./images.js";
import { change, refresh, request, state } from "./state.js";
import { emptyState, h, toast } from "./ui.js";

const ORDER = Object.keys({ active: 1, idea: 1, paused: 1, done: 1 });
export const projectsOf = (area) => state.projects.filter((project) => project.area === area)
  .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));

export async function newProject(area) {
  try {
    const { id } = await change("POST", "projects", { area });
    location.hash = `projeto/${id}`;
    setTimeout(() => editor?.focusTitle(), 50); // depois da troca de página
  } catch (error) {
    toast(error.message);
  }
}

export const projectCard = (project) => h("a.card.project-card", { href: `#projeto/${project.id}`, "data-key": `project-${project.id}` },
  project.cover && image(project.cover),
  h("h2", project.icon && `${project.icon} `, project.title || "Sem título"),
  project.excerpt && h("p.muted", project.excerpt),
  h("p.details", h("span.tag", STATUS[project.status]), project.share && h("span", "Compartilhado"), project.todos > 0 && h("span", `${project.done} de ${project.todos} tarefas`)));

let editor = null;
export function projectView(project) {
  if (!project) {
    return [h("section.card", emptyState("link", "Projeto não encontrado", "Ele foi excluído ou ainda não chegou a este aparelho."))];
  }
  if (editor?.id === project.id) editor.update(project);
  else {
    leaveProject();
    editor = createEditor(project, CONTENT.map((tab) => [tab.id, tab.label]));
  }
  return [editor.root];
}

// Ao sair da página, grava o que faltava e envia aos outros aparelhos.
export async function leaveProject() {
  const last = editor;
  editor = null;
  if (!last) return;
  await last.close();
  await refresh({ onlyIfChanged: true }).catch(() => {});
  if (state.sync.connected) request("POST", "sync").catch(() => {});
}
document.addEventListener("visibilitychange", () => { if (document.hidden) editor?.flush(); });
