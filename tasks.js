import { change, state, tryChange } from "./state.js";
import { emptyState, formatDate, h, openForm, pageHeader, toast } from "./ui.js";

const REPEATS = {
  "": "Não repete", "day/1": "Todo dia", "week/1": "Toda semana", "week/2": "A cada 2 semanas",
  "month/1": "Todo mês", "month/2": "A cada 2 meses", "month/3": "A cada 3 meses", "month/6": "A cada 6 meses", "month/12": "Todo ano",
};
const repeatKey = (task) => (task.repeat_unit ? `${task.repeat_unit}/${task.repeat_every}` : "");
export const areaLabel = (id) => CONTENT.find((tab) => tab.id === id).label;

export function editTask(task = {}) {
  openForm({
    title: task.id ? "Editar tarefa" : "Nova tarefa",
    fields: [
      { name: "title", label: "Tarefa", value: task.title, required: true, maxLength: 200 },
      { name: "area", label: "Área", options: CONTENT.map((tab) => [tab.id, tab.label]), value: task.area ?? "home" },
      { name: "due", label: "Data", type: "date", value: task.due },
      { name: "repeat", label: "Repetição", options: Object.entries(REPEATS), value: repeatKey(task) },
      { name: "notes", label: "Notas", type: "textarea", value: task.notes },
    ],
    save: ({ repeat, ...values }) => {
      const [unit, every] = repeat.split("/");
      const body = { ...values, repeat_unit: unit || null, repeat_every: Number(every) || 1 };
      return task.id ? change("PATCH", `tasks/${task.id}`, body) : change("POST", "tasks", body);
    },
    remove: task.id && (() => change("DELETE", `tasks/${task.id}`)),
  });
}

async function toggle(task) {
  if (task.done_on) return tryChange("POST", `tasks/${task.id}/undo`);
  const result = await tryChange("POST", `tasks/${task.id}/complete`);
  if (result) {
    toast(result.due ? `Feita. Próxima: ${formatDate(result.due, state.today)}` : "Tarefa feita",
      { label: "Desfazer", run: () => tryChange("POST", `tasks/${task.id}/undo`) });
  }
}

export function taskList(tasks, { showArea = true } = {}) {
  return h("ul.rows", tasks.map((task) => {
    const late = !task.done_on && task.due && task.due < state.today;
    const details = [
      showArea && h("span.tag", { "data-area": task.area }, areaLabel(task.area)),
      task.done_on ? h("span", "Feita: " + formatDate(task.done_on, state.today))
        : task.due && h(late ? "span.late" : "span", (late ? "Atrasada: " : "") + formatDate(task.due, state.today)),
      task.repeat_unit && h("span", REPEATS[repeatKey(task)] ?? "Repete"),
    ];
    return h(task.done_on ? "li.done" : "li",
      h("input", { type: "checkbox", checked: Boolean(task.done_on), "data-key": `task-${task.id}`, "aria-label": `Concluir ${task.title}`, onchange: () => toggle(task) }),
      h("button.row", { type: "button", "data-key": `edit-task-${task.id}`, onclick: () => editTask(task) },
        h("span.name", task.title),
        task.notes && h("span.notes", task.notes),
        h("span.details", details)));
  }));
}

export function tasksView() {
  const open = state.tasks.filter((task) => !task.done_on);
  const done = state.tasks.filter((task) => task.done_on).sort((a, b) => b.done_on.localeCompare(a.done_on));
  const groups = [
    ["Atrasadas", open.filter((t) => t.due && t.due < state.today)],
    ["Hoje", open.filter((t) => t.due === state.today)],
    ["Próximas", open.filter((t) => t.due > state.today)],
    ["Sem data", open.filter((t) => !t.due)],
  ].filter(([, tasks]) => tasks.length);
  return [
    pageHeader("tasks", "Tarefas", "Rotinas de casa, estudos e compromissos.", { label: "Nova tarefa", run: () => editTask() }),
    !open.length && h("section.card", emptyState("tasks", "Nenhuma tarefa aberta", "Crie uma rotina de casa ou um estudo da semana.")),
    groups.map(([name, tasks]) => h("section.card", h("h2", name), taskList(tasks))),
    done.length > 0 && h("details.card", { "data-key": "done" }, h("summary", `Concluídas (${done.length})`), taskList(done)),
  ];
}
