import { change, state, tryChange } from "./state.js";
import { formatDate, h, inDays, money, openForm, pageHeader, toast } from "./ui.js";

const PRIORITIES = { 1: "Urgente", 2: "Importante", 3: "Pode esperar" };
export const EXPIRY_ALERT_DAYS = 30;
const cost = (item) => Math.round((item.price_cents ?? 0) * item.quantity);
export const total = (items) => items.reduce((sum, item) => sum + cost(item), 0);
export const toBuy = () => state.items.filter((item) => item.status === "buy");
export const expiring = () => state.items
  .filter((item) => item.status === "have" && item.expires && inDays(state.today, item.expires) <= EXPIRY_ALERT_DAYS)
  .sort((a, b) => a.expires.localeCompare(b.expires));

export function editItem(item = {}) {
  openForm({
    title: item.id ? "Editar item" : "Novo item",
    fields: [
      { name: "name", label: "Item", value: item.name, required: true, maxLength: 200 },
      { name: "status", label: "Situação", options: [["buy", "Comprar"], ["have", "Tenho em casa"]], value: item.status ?? "buy" },
      { name: "priority", label: "Prioridade", options: Object.entries(PRIORITIES), value: item.priority ?? 2 },
      { name: "quantity", label: "Quantidade", type: "number", min: 0, step: "any", required: true, value: item.quantity ?? 1 },
      { name: "price", label: "Preço por unidade (R$)", type: "number", min: 0, step: "0.01", value: item.price_cents == null ? "" : item.price_cents / 100 },
      { name: "expires", label: "Validade", type: "date", value: item.expires },
      { name: "notes", label: "Notas", type: "textarea", value: item.notes },
    ],
    save: ({ price, ...values }) => {
      const body = {
        ...values,
        priority: Number(values.priority),
        quantity: Number(values.quantity),
        price_cents: price === "" ? null : Math.round(Number(price) * 100),
      };
      return item.id ? change("PATCH", `items/${item.id}`, body) : change("POST", "items", body);
    },
    remove: item.id && (() => change("DELETE", `items/${item.id}`)),
  });
}

async function move(item, status) {
  const result = await tryChange("PATCH", `items/${item.id}`, { status });
  if (result) {
    toast(status === "have" ? `${item.name}: agora em casa.` : `${item.name}: de volta às compras.`,
      { label: "Desfazer", run: () => tryChange("PATCH", `items/${item.id}`, { status: item.status }) });
  }
}

export function itemList(items) {
  return h("ul.rows", items.map((item) => {
    const buying = item.status === "buy";
    const days = item.expires && inDays(state.today, item.expires);
    return h("li",
      h("button.move", { type: "button", "data-key": `item-${item.id}`, "aria-label": `${buying ? "Comprei" : "Repor"}: ${item.name}`, onclick: () => move(item, buying ? "have" : "buy") }, buying ? "Comprei" : "Repor"),
      h("button.row", { type: "button", "data-key": `edit-item-${item.id}`, onclick: () => editItem(item) },
        h("span.name", item.name),
        item.notes && h("span.notes", item.notes),
        h("span.details",
          item.quantity !== 1 && h("span", `Quantidade: ${item.quantity.toLocaleString("pt-BR")}`),
          item.price_cents != null && h("span", money(cost(item))),
          item.expires && h(days <= EXPIRY_ALERT_DAYS ? "span.late" : "span", `${days < 0 ? "Venceu" : "Vence"}: ${formatDate(item.expires, state.today)}`))));
  }));
}

export function itemsView() {
  const buy = toBuy();
  const have = state.items.filter((item) => item.status === "have")
    .sort((a, b) => (a.expires ?? "9999").localeCompare(b.expires ?? "9999"));
  const noPrice = buy.filter((item) => item.price_cents == null).length;
  return [
    pageHeader("cart", "Compras",
      !buy.length ? "Nada para comprar."
        : noPrice === buy.length ? `${buy.length} para comprar. Informe os preços para ver o total.`
          : `Total estimado: ${money(total(buy))}${noPrice ? ` (${noPrice} sem preço)` : ""}`,
      { label: "Novo item", run: () => editItem() }),
    Object.entries(PRIORITIES).map(([priority, name]) => {
      const items = buy.filter((item) => item.priority === Number(priority));
      return items.length > 0 && h("section.card", h("h2", name), itemList(items));
    }),
    h("section.card", h("h2", "Tenho em casa"),
      have.length ? itemList(have) : h("p.muted", "Os itens marcados com “Comprei” aparecem aqui, com a validade.")),
  ];
}
