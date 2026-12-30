/* ============================================================
   sparkBook · src/ui/iconNames.ts
   The pictures the app draws, by their name in the pack they come
   from. Only these are shipped. After a change here run
   `node scripts/make-icons.mjs`, which takes them from the packs.
   ============================================================ */

/** Our LangId (extension) → VS Code Material Icon Theme icon name. */
export const LANG_ICON_NAME: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript", tsx: "typescript",
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  vue: "vue", svelte: "svelte",
  html: "html", htm: "html", xhtml: "html", svg: "html",
  css: "css", scss: "sass", sass: "sass", less: "less",
  json: "json", jsonc: "json",
  yaml: "yaml", yml: "yaml", toml: "toml",
  ini: "settings", conf: "settings",
  xml: "xml",
  py: "python", rs: "rust", go: "go",
  c: "c", h: "c",
  cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hxx: "cpp",
  java: "java",
  kt: "java", kts: "java",
  scala: "scala", clj: "clojure",
  cs: "visualstudio", csx: "visualstudio",
  fs: "visualstudio", fsx: "visualstudio",
  vb: "visualstudio",
  swift: "swift", m: "c", mm: "cpp",
  php: "php", rb: "ruby",
  pl: "perl", pm: "perl",
  lua: "javascript",
  r: "python",
  hs: "haskell", ml: "haskell",
  ex: "elixir", exs: "elixir",
  erl: "erlang",
  dart: "dart",
  sh: "console", bash: "console", zsh: "console",
  ps1: "powershell",
  bat: "console", cmd: "console",
  makefile: "makefile", mk: "makefile",
  dockerfile: "docker",
  nginx: "nginx",
  tf: "terraform", hcl: "hcl",
  graphql: "graphql", gql: "graphql",
  md: "markdown", markdown: "markdown",
  sql: "database",
};
