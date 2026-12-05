import { expect, it, vi } from "vitest";
import { createCommand } from "./command";

it("locks each control until its write resolves, including writes of the current value", async () => {
  const fan = createCommand();
  const filter = createCommand();
  const write = vi.fn(async () => {});
  let finish!: (mode: string) => void;
  const currentMode = new Promise<string>((resolve) => { finish = resolve; });
  const first = fan.run(() => currentMode);
  expect(fan.status()).toBe("pending");
  await fan.run(write);
  expect(write).not.toHaveBeenCalled();
  await expect(filter.run(async () => "reset")).resolves.toBe("reset");
  finish("auto");
  await expect(first).resolves.toBe("auto");
  expect(fan.status()).toBe("idle");
});

it("allows a retry after failed feedback and blocks duplicate answers after acknowledging", async () => {
  const feedback = createCommand();
  const answer = (written: boolean) => written ? "saved" : "acknowledged";
  const error = new Error("write failed");
  await expect(feedback.run(async () => { throw error; }, answer)).rejects.toBe(error);
  expect(feedback.status()).toBe("failed");

  let finish!: (written: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { finish = resolve; });
  const first = feedback.run(() => pending, answer);
  const duplicate = vi.fn(async () => true);
  await feedback.run(duplicate, answer);
  finish(false);
  await first;
  await feedback.run(duplicate, answer);
  expect(duplicate).not.toHaveBeenCalled();
  expect(feedback.status()).toBe("acknowledged");

  const correction = createCommand();
  await correction.run(async () => true, answer);
  expect(correction.status()).toBe("saved");
});
