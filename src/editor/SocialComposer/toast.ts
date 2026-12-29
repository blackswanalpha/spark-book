export const toast = (kind: "error" | "info", title: string, body?: string) =>
  window.dispatchEvent(new CustomEvent(`spark:toast:${kind}`, { detail: { title, body } }));
