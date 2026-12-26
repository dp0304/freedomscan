import { describe, expect, it } from "vitest";
import { Room } from "../src/http/room.ts";

/** The room that all people without an account share for the files they send. */

/** Somebody who is inside until they are told to go. */
function visit(room: Room, who: string, bytes: number, log: string[]) {
  let leave!: () => void;
  const until = new Promise<void>((go) => (leave = go));
  const name = `${who}${bytes}`;
  const done = room
    .within(who, bytes, async () => {
      log.push(`in ${name}`);
      await until;
    })
    .then(
      () => log.push(`out ${name}`),
      (err: { status: number }) => log.push(`${err.status} ${name}`),
    );
  return { leave, done };
}
const settle = () => new Promise((r) => setTimeout(r, 5));
/** Who has got in, one after the other. */
const inside = (log: string[]) => log.filter((l) => l.startsWith("in ")).map((l) => l.slice(3));

describe("room for the files of strangers", () => {
  it("lets in as many as fit, and the next one when somebody goes", async () => {
    const [room, log] = [new Room(100), [] as string[]];
    const [a, b, c] = [visit(room, "a", 50, log), visit(room, "b", 40, log), visit(room, "c", 30, log)];
    await settle();
    expect(inside(log)).toEqual(["a50", "b40"]);
    b.leave();
    await settle();
    expect(inside(log)).toEqual(["a50", "b40", "c30"]);
    a.leave();
    c.leave();
    await Promise.all([a.done, c.done]);
    // All of it is free again.
    const d = visit(room, "d", 100, log);
    await settle();
    expect(log.at(-1)).toBe("in d100");
    d.leave();
    await d.done;
  });

  it("gives one address half of it, but always one file", async () => {
    const [room, log] = [new Room(100), [] as string[]];
    const all = [visit(room, "a", 30, log), visit(room, "a", 30, log), visit(room, "a", 20, log), visit(room, "b", 50, log)];
    await settle();
    // a's second file waits for a's first one, and is in nobody's way.
    expect(inside(log)).toEqual(["a30", "a20", "b50"]);
    all[0]!.leave();
    await settle();
    expect(inside(log).slice(3)).toEqual(["a30"]);
    for (const v of all) v.leave();
    await Promise.all(all.map((v) => v.done));
    // More than half, when nothing else of theirs is there; and more than the whole room is the whole room.
    for (const bytes of [80, 1000]) {
      const large = visit(room, "a", bytes, log);
      await settle();
      expect(log.at(-1)).toBe(`in a${bytes}`);
      large.leave();
      await large.done;
    }
  });

  it("lets no small file overtake a large one that waits for room", async () => {
    const [room, log] = [new Room(100), [] as string[]];
    const all = [visit(room, "a", 60, log), visit(room, "b", 60, log), visit(room, "c", 10, log)];
    await settle();
    expect(inside(log)).toEqual(["a60"]);
    all[0]!.leave();
    await settle();
    expect(inside(log)).toEqual(["a60", "b60", "c10"]);
    for (const v of all) v.leave();
    await Promise.all(all.map((v) => v.done));
  });

  it("asks to come again when nothing gets free in time, and lets the next one in", async () => {
    const [room, log] = [new Room(100, 40), [] as string[]];
    const all = [visit(room, "a", 60, log), visit(room, "b", 60, log)];
    await settle();
    const late = new Promise((r) => setTimeout(r, 20)).then(() => visit(room, "c", 10, log));
    await all[1]!.done;
    await settle();
    expect(inside(log)).toEqual(["a60", "c10"]);
    expect(log).toContain("503 b60");
    all[0]!.leave();
    (await late).leave();
    await Promise.all([all[0]!.done, (await late).done]);
  });

  it("is free again after something went wrong inside", async () => {
    const room = new Room(100);
    for (let i = 0; i < 5; i++) await expect(room.within("a", 100, () => Promise.reject(new Error("no PDF")))).rejects.toThrow("no PDF");
    expect(await room.within("a", 100, async () => "fine")).toBe("fine");
  });

  it("has a few places to wait for one address, and more for all", async () => {
    const [room, log] = [new Room(10), [] as string[]];
    const all = [visit(room, "z", 10, log)];
    for (let i = 0; i < 25; i++) all.push(visit(room, "a", 1, log));
    await settle();
    expect(log.filter((l) => l === "503 a1")).toHaveLength(5);
    for (let i = 0; i < 90; i++) all.push(visit(room, `p${i}`, 1, log));
    await settle();
    expect(log.filter((l) => l.startsWith("503 p"))).toHaveLength(10);
    for (const v of all) v.leave();
    await Promise.all(all.map((v) => v.done));
    expect(log.filter((l) => l.startsWith("out"))).toHaveLength(1 + 20 + 80);
  });
});
