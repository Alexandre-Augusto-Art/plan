import { change, request, rerender, state, tryChange } from "./state.js";
import { addDays, cardTitle, emptyState, h, openForm, pageHeader, toast } from "./ui.js";
import { taskList } from "./tasks.js";
import { miniCalendar, monthRange } from "./calendar.js";

const FRESH_MS = 60_000;
const cache = new Map(); // "de/até" -> { events, calendars, error, at, loading }
let start = null; // primeiro dia em exibição; nulo = hoje

const isoDay = (date) => date.toLocaleDateString("sv");
const clock = (value) => new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

// Devolve o que já foi carregado e busca de novo quando está velho.
function load(from, to) {
  const key = `${from}/${to}`;
  const entry = cache.get(key) ?? { at: 0 };
  cache.set(key, entry);
  if (!entry.loading && Date.now() - entry.at > FRESH_MS) {
    entry.loading = true;
    request("GET", `agenda?from=${from}&to=${to}`)
      .then((data) => Object.assign(entry, data, { error: null }))
      .catch((error) => { entry.error = error.message; })
      .finally(() => {
        Object.assign(entry, { loading: false, at: Date.now() });
        rerender();
      });
  }
  return entry;
}

const expire = () => cache.forEach((entry) => { entry.at = 0; });
// Eventos do próprio Plan ficam nos dados sincronizados; os demais, no Google.
const PLAN = { id: "plan", name: "Plan (computador e celular)" };
const isConnected = () => Boolean(state.google?.connected);
const planEvents = () => state.events.map((event) => ({
  ...event, calendar: PLAN.id, calendarName: "Plan", color: "var(--lime)", editable: true,
}));
async function changeEvent(method, { calendar, id, ...values }) {
  if (calendar === PLAN.id) return change(method, id ? `entries/${id}` : "entries", values);
  const body = { ...values, calendar, id };
  await request(method, "events", body);
  expire();
  rerender();
}

const firstDay = (event) => (event.allDay ? event.start : isoDay(new Date(event.start)));
// O fim do Google é exclusivo: um evento até meia-noite termina no dia anterior.
const lastDay = (event) => (event.allDay ? addDays(event.end, -1)
  : isoDay(new Date(Math.max(new Date(event.start), new Date(event.end) - 1))));

function editEvent(event, calendars) {
  const timed = event.id && !event.allDay;
  openForm({
    title: event.id ? "Editar evento" : "Novo evento",
    note: [
      event.recurring && "Este evento se repete: a mudança vale só para este dia.",
      event.guests && "Os convidados não recebem e-mail sobre mudanças feitas aqui.",
    ].filter(Boolean).join(" "),
    fields: [
      { name: "title", label: "Evento", value: event.title, required: true, maxLength: 200 },
      { name: "date", label: "Data", type: "date", required: true, value: event.id ? firstDay(event) : event.date },
      { name: "start", label: "Início (vazio = dia todo)", type: "time", value: timed ? clock(event.start) : "" },
      { name: "end", label: "Fim (vazio = uma hora)", type: "time", value: timed ? clock(event.end) : "" },
      { name: "endDate", label: "Até o dia (se durar mais de um)", type: "date", value: event.id ? (event.allDay ? lastDay(event) : isoDay(new Date(event.end))) : "" },
      !event.id && { name: "calendar", label: "Agenda", options: calendars.map((c) => [c.id, c.name]), value: calendars[0]?.id },
      { name: "location", label: "Local", value: event.location },
      { name: "notes", label: "Notas", type: "textarea", value: event.notes },
    ].filter(Boolean),
    save: (values) => {
      // Mudou só o dia de início: um evento de um dia continua com um dia.
      if (event.id && values.date !== firstDay(event) && firstDay(event) === values.endDate) values.endDate = values.date;
      return event.id
        ? changeEvent("PATCH", { ...values, calendar: event.calendar, id: event.id })
        : changeEvent("POST", values);
    },
    remove: event.id && (() => changeEvent("DELETE", { calendar: event.calendar, id: event.id })),
  });
}

function eventList(events, day) {
  return h("ul.rows", events.map((event) => {
    const several = firstDay(event) !== lastDay(event);
    const time = event.allDay ? "Dia todo"
      : `${firstDay(event) === day ? clock(event.start) : "…"} – ${lastDay(event) === day ? clock(event.end) : "…"}`;
    const content = [
      h("span.name", event.title),
      h("span.details", h("span", time), several && h("span", `até ${new Date(lastDay(event) + "T12:00:00").toLocaleDateString("pt-BR", { day: "numeric", month: "short" })}`),
        event.location && h("span", event.location), h("span", event.calendarName)),
    ];
    return h("li.event", { style: event.color ? `border-left-color: ${event.color}` : undefined },
      event.editable
        ? h("button.row", { type: "button", "data-key": `event-${day}-${event.id}`, onclick: () => editEvent(event) }, content)
        : h("a.row", { href: event.link, target: "_blank", rel: "noopener", title: "Abrir no Google Agenda" }, content));
  }));
}

const onDay = (events, day) => [...planEvents(), ...(events ?? [])].filter((event) => firstDay(event) <= day && lastDay(event) >= day)
  .sort((a, b) => b.allDay - a.allDay || new Date(a.start) - new Date(b.start));

// Calendário do mês, com pontos nos dias que têm tarefas ou eventos.
export function agendaCalendar(selected) {
  const { from, to } = monthRange();
  const { events } = isConnected() ? load(from, to) : {};
  const colorsOn = (day) => [
    ...state.tasks.filter((task) => !task.done_on && task.due === day).map((task) => `var(--${task.area})`),
    ...onDay(events, day).map((event) => event.color ?? "var(--muted)"),
  ];
  return miniCalendar(colorsOn, (day) => {
    start = day;
    if (location.hash === "#agenda") rerender();
    else location.hash = "agenda";
  }, selected);
}

// Cartão da tela Hoje.
export function todayEvents() {
  const { events, error } = isConnected() ? load(state.today, addDays(state.today, 6)) : { events: [] };
  const list = onDay(events, state.today);
  return h("section.card", cardTitle("calendar", "Eventos de hoje", "#agenda"),
    list.length > 0 && eventList(list, state.today),
    error ? h("p.late", error) : !list.length && (events ? emptyState("calendar", "Nenhum evento hoje", "Aproveite o dia livre.") : h("p.muted", "Carregando…")));
}

async function connect() {
  const result = await tryChange("POST", "google");
  if (result) location.href = result.url;
}

function setup() {
  const { configured, problem } = state.google;
  const file = h("input", {
    type: "file", accept: ".json,application/json", "data-key": "google-file",
    onchange: async () => {
      let json;
      try {
        json = JSON.parse(await file.files[0].text());
      } catch {
        return toast("Não consegui ler este arquivo. Escolha o JSON baixado do Google.");
      }
      return tryChange("PUT", "google", json);
    },
  });
  return h("section.card",
    cardTitle("link", "Conectar ao Google Agenda"),
    problem && h("p.late", { role: "alert" }, problem),
    h("p", "Opcional. Mostra aqui os eventos do Google. As tarefas com data também vão para uma agenda separada chamada “Plan”, visível no aplicativo do Google."),
    h("p", h("a", { href: "guia-google.html", target: "_blank" }, "Como criar a credencial, passo a passo")),
    h("label", h("span", configured ? "Trocar o arquivo da credencial" : "Arquivo da credencial (JSON)"), file),
    configured && h("button.primary", { type: "button", "data-key": "google-connect", onclick: connect }, "Conectar com o Google"));
}

export function agendaView() {
  const connected = isConnected();
  const problem = state.google?.problem;
  const from = start ?? state.today;
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const { events, calendars, error, loading } = connected ? load(from, days[6]) : {};
  const go = (day) => () => { start = day; rerender(); };
  return [
    pageHeader("calendar", "Agenda", connected ? "Eventos do Plan e do Google, com as suas tarefas." : "Seus eventos e as tarefas com data.",
      { label: "Novo evento", run: () => editEvent({ date: from }, [PLAN, ...(calendars ?? [])]) }),
    h("div.split",
      h("div.column",
        h("section.card", agendaCalendar(days)),
        state.google && !connected && setup(),
        connected && h("details.card", { "data-key": "google-settings" }, h("summary", "Conexão com o Google"),
          h("p", "Ao desconectar, os eventos e a agenda “Plan” continuam no Google."),
          h("button.danger", { type: "button", onclick: async () => { cache.clear(); await tryChange("DELETE", "google"); } }, "Desconectar"))),
      h("div.column",
        h("div.actions",
          h("button", { type: "button", "data-key": "prev", onclick: go(addDays(from, -7)) }, "Semana anterior"),
          h("button", { type: "button", "data-key": "now", disabled: from === state.today, onclick: go(null) }, "Hoje"),
          h("button", { type: "button", "data-key": "next", onclick: go(addDays(from, 7)) }, "Próxima semana"),
          h("span.spacer"),
          connected && h("button", { type: "button", "data-key": "reload", disabled: loading, onclick: () => { expire(); rerender(); } }, "Atualizar")),
        error && h("p.late", { role: "alert" }, error),
        connected && problem && h("p.late", { role: "alert" }, `Tarefas não enviadas ao Google: ${problem}`),
        connected && !events && !error && h("p.muted", "Carregando…"),
        days.map((day) => {
          const list = onDay(events, day);
          const tasks = state.tasks.filter((task) => !task.done_on && task.due === day);
          return h(`section.card${list.length + tasks.length ? "" : ".empty"}`,
            h("h2", new Date(day + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })),
            list.length > 0 && eventList(list, day),
            tasks.length > 0 && taskList(tasks));
        }))),
  ];
}
