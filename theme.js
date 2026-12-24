// Carregado antes da página para não piscar na cor errada. Escuro é o padrão.
try {
  if (localStorage.getItem("plan-theme") === "light") document.documentElement.dataset.theme = "light";
} catch { /* sem armazenamento: fica no escuro */ }
