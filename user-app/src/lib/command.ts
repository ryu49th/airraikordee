import { useSyncExternalStore } from "react";
import type { Backend } from "./backend";

type Status = "idle" | "pending" | "saved" | "acknowledged" | "failed";

export function createCommand() {
  let status: Status = "idle";
  const listeners = new Set<() => void>();
  const publish = (next: Status) => {
    status = next;
    listeners.forEach((listener) => listener());
  };

  return {
    status: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async run<T>(write: () => Promise<T>, answer?: (result: T) => "saved" | "acknowledged") {
      if (status === "pending" || status === "saved" || status === "acknowledged") return;
      publish("pending");
      try {
        const result = await write();
        publish(answer ? answer(result) : "idle");
        return result;
      } catch (error) {
        publish(answer ? "failed" : "idle");
        throw error;
      }
    },
  };
}

const commands = new WeakMap<Backend, Map<string, ReturnType<typeof createCommand>>>();

export function useCommand(be: Backend, houseId: string, control: string) {
  let controls = commands.get(be);
  if (!controls) {
    controls = new Map();
    commands.set(be, controls);
  }
  const key = JSON.stringify([houseId, control]);
  let command = controls.get(key);
  if (!command) {
    command = createCommand();
    controls.set(key, command);
  }
  return { status: useSyncExternalStore(command.subscribe, command.status, command.status), run: command.run };
}
