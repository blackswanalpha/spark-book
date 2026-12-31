/* ============================================================
   sparkBook · src/store/environments.ts

   The machines reached over SSH, and what the last check of each one
   found. The machines are kept like threads.ts: environments.json through
   the Tauri Store plugin, with localStorage as the mirror. A check is not
   kept, since it says nothing about the machine after a restart.
   ============================================================ */
import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { isTauri } from "@bridge/commands";
import { hostErrorMessage } from "@bridge/checkpoint";
import { envCheck, type Checked } from "@bridge/environments";
import { readAddress, type Address } from "@shell/ssh";

export interface Machine extends Address {
  id: string;
  /** Empty shows the host. */
  name: string;
  pinned: boolean;
}

/** None is "Not checked". */
export type Check = { state: "checking" } | Checked;

interface Kept { machines: Machine[] }

const STORE_FILE = "environments.json";
const STORE_KEY = "spark.environments";
export const MAX_NAME = 80;

export const nameOf = (m: Machine) => m.name || m.host;
const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

/* ---------- Coercion: the file may be old, or edited by hand ---------- */

const text = (v: unknown) => (typeof v === "string" ? v : "");

export function coerceEnvironments(raw: unknown): Kept {
  const list = (raw as Partial<Kept> | null)?.machines;
  const seen = new Set<string>();
  const machines = (Array.isArray(list) ? list : []).flatMap((x: Partial<Machine> | null): Machine[] => {
    const id = text(x?.id);
    if (!x || !/^[a-zA-Z0-9-]+$/.test(id) || seen.has(id)) return [];
    // The same gate as the form: what it would refuse never reaches a shell.
    const address = readAddress({ host: text(x.host), user: text(x.user), port: String(x.port ?? ""), folder: text(x.folder) });
    if ("problem" in address) return [];
    seen.add(id);
    return [{ id, ...address, name: cleanName(text(x.name)), pinned: x.pinned === true }];
  });
  return { machines };
}

/* ---------- Persistence ---------- */

let store: LazyStore | null = null;
const getStore = () => (isTauri ? (store ??= new LazyStore(STORE_FILE, { autoSave: false })) : null);

let loaded: Promise<void> | undefined;

/** Read the machines, the first time it is called. */
export function loadEnvironments(): Promise<void> {
  loaded ??= (async () => {
    let raw: unknown = null;
    try { raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null"); } catch { /* read the file */ }
    if (!raw) raw = await getStore()?.get(STORE_KEY).catch(() => null);
    const { machines } = coerceEnvironments(raw);
    // Behind any that was added while the file was read.
    useEnvironments.setState((s) => ({ machines: [...s.machines, ...machines] }));
  })();
  return loaded;
}

async function save(): Promise<void> {
  await loadEnvironments();
  const kept: Kept = { machines: useEnvironments.getState().machines };
  try { localStorage.setItem(STORE_KEY, JSON.stringify(kept)); } catch { /* full: the file still has it */ }
  const s = getStore();
  if (!s) return;
  await s.set(STORE_KEY, kept);
  await s.save();
}

/* ---------- Store ---------- */

interface EnvironmentsStore extends Kept {
  checks: Record<string, Check>;
  /** Returns the id of the new machine. */
  add: (address: Address, name: string) => string;
  rename: (id: string, name: string) => void;
  pin: (id: string, pinned: boolean) => void;
  remove: (id: string) => void;
  /** Sign in once and note what is there. */
  check: (id: string) => Promise<void>;
}

export const useEnvironments = create<EnvironmentsStore>((set, get) => {
  const put = (machines: Machine[]) => {
    set({ machines });
    void save().catch((e) => console.error("environments were not saved", e));
  };
  const change = (id: string, to: Partial<Machine>) => put(get().machines.map((m) => (m.id === id ? { ...m, ...to } : m)));
  return {
    machines: [],
    checks: {},
    add: (address, name) => {
      const id = crypto.randomUUID();
      put([{ id, ...address, name: cleanName(name), pinned: false }, ...get().machines]);
      return id;
    },
    rename: (id, name) => change(id, { name: cleanName(name) }),
    pin: (id, pinned) => change(id, { pinned }),
    remove: (id) => {
      const { [id]: _gone, ...checks } = get().checks;
      set({ checks });
      put(get().machines.filter((m) => m.id !== id));
    },
    check: async (id) => {
      const machine = get().machines.find((m) => m.id === id);
      if (!machine || get().checks[id]?.state === "checking") return;
      const mine: Check = { state: "checking" };
      set({ checks: { ...get().checks, [id]: mine } });
      const found = await envCheck(machine).catch((e): Checked => ({ state: "failed", why: "other", said: hostErrorMessage(e) }));
      // The machine may have been removed in the meantime.
      if (get().checks[id] === mine) set({ checks: { ...get().checks, [id]: found } });
    },
  };
});
