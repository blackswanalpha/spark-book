/** Show a message in the app's corner. The shell listens for these. */
export function toast(kind: "error" | "info", title: string, body: string): void {
  window.dispatchEvent(new CustomEvent(`spark:toast:${kind}`, { detail: { title, body } }));
}
