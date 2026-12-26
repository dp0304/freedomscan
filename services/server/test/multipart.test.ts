import { describe, expect, it } from "vitest";
import { formFile, formText, partsOf, type Form } from "../src/http/multipart.ts";

/** Forms with files, read without copying the files about. */

const form = (text: string, boundary = "b") => partsOf(Buffer.from(text.replaceAll("\n", "\r\n"), "utf8"), boundary);
const part = (head: string, body = "x") => `--b\n${head}\n\n${body}\n--b--\n`;
const plain = (f: Form | null) => f?.map((p) => [p.name, p.fileName, p.bytes.toString("latin1")]) ?? null;

describe("a form with files", () => {
  it("gives its parts in order, each with its own bytes", () => {
    expect(plain(form('--b\nContent-Disposition: form-data; name="file"; filename="a.pdf"\nContent-Type: application/pdf\n\n%PDF\n1\n--b\ncontent-disposition:form-data;name=itemId\n\nlease\n--b--\n'))).toEqual([
      ["file", "a.pdf", "%PDF\r\n1"],
      ["itemId", null, "lease"],
    ]);
  });

  it("takes what programs do differently", () => {
    const file = (name: string) => form(part(`Content-Disposition: form-data; name="file"; ${name}`))?.[0]?.fileName;
    // Browsers write three characters as numbers and the others as they are, the phone app writes all of them so.
    expect(file('filename="租約 %22A%22.pdf"')).toBe('租約 "A".pdf');
    expect(file('filename="%E7%A7%9F%E7%B4%84.pdf"')).toBe("租約.pdf");
    expect(file('filename="100%.pdf"')).toBe("100%.pdf");
    expect(file('filename="50% %22off%22.pdf"')).toBe('50% "off".pdf');
    expect(file('filename="a\\"b\\\\c.pdf"')).toBe('a"b\\c.pdf');
    expect(file('filename="old;name.pdf"; filename*=UTF-8\'\'neuer%20Name.pdf')).toBe("neuer Name.pdf");
    expect(file("filename=scan.pdf")).toBe("scan.pdf");
    expect(file('filename=""')).toBe("");
    // Something before the first line and after the last one; spaces behind the boundary.
    expect(plain(form('hello\n--b  \nContent-Disposition: form-data; name="a"\n\n1\n--b--\nbye'))).toEqual([["a", null, "1"]]);
    expect(plain(form("--b--\n"))).toEqual([]);
    expect(plain(form(part('Content-Type: text/plain\nContent-Disposition: form-data; name="a"', "")))).toEqual([["a", null, ""]]);
  });

  it("isn't fooled by a file that has something like the boundary in it", () => {
    for (const inside of ["\n--", "\n--a", "--b", "\n\n--", "\n-b--\n", "a\n--\nb"]) expect(plain(form(part('Content-Disposition: form-data; name="file"; filename="a"', inside)))).toEqual([["file", "a", inside.replaceAll("\n", "\r\n")]]);
  });

  it("is refused when it is cut off, or none at all", () => {
    const whole = part('Content-Disposition: form-data; name="file"; filename="a.pdf"', "0123456789").replaceAll("\n", "\r\n");
    const sent = Buffer.from(whole);
    for (let n = 0; n < sent.length - 4; n++) expect(partsOf(sent.subarray(0, n), "b"), String(n)).toBeNull();
    for (const text of ["", "name=value", "--c\n\nx\n--c--", part("Content-Disposition: attachment; name=a"), part("Content-Disposition: form-data; filename=a"), part("X: y"), '--b Content-Disposition: form-data; name="a"\n\n1\n--b--'])
      expect(form(text), text).toBeNull();
    // Nobody writes such a head, or so many parts.
    expect(form(part(`Content-Disposition: form-data; name="a"\nX: ${"y".repeat(20_000)}`))).toBeNull();
    expect(form(`${'--b\nContent-Disposition: form-data; name="a"\n\n1\n'.repeat(5001)}--b--`)).toBeNull();
  });

  it("holds what the platform finds in it, whatever is in the files", async () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    const pieces = ["\r\n", "--", "\r", "\n", "-", ":", '"', "\0", "ÿ", "form-data", "\r\n\r\n", "\r\n--", "----formdata-undici-0"];
    for (let round = 0; round < 60; round++) {
      const sent = new FormData();
      const names = Array.from({ length: 1 + random(4) }, () => ["file", "files[]", "meta", 'a"b', "名"][random(5)]!);
      for (const name of names) {
        const bytes = Buffer.concat(Array.from({ length: random(30) }, () => (random(2) ? Buffer.from(pieces[random(pieces.length)]!, "latin1") : Buffer.from([random(256), random(256)]))));
        if (random(3)) sent.append(name, new File([bytes], ["a.pdf", 'b "1".pdf', "租約.pdf", "x;y.pdf", ""][random(5)]!));
        else sent.append(name, bytes.toString("utf8").replace(/\r\n|\r|\n/g, "\r\n"));
      }
      const res = new Response(sent);
      const type = res.headers.get("content-type")!;
      const body = Buffer.from(await res.arrayBuffer());
      const theirs = await Promise.all([...(await new Response(body, { headers: { "content-type": type } }).formData())].map(async ([name, v]) => (typeof v === "string" ? [name, null, v] : [name, v.name, Buffer.from(await v.arrayBuffer()).toString("latin1")])));
      const ours = partsOf(body, /boundary=(.*)$/.exec(type)![1]!)!.map((p) => [p.name, p.fileName, p.bytes.toString(p.fileName === null ? "utf8" : "latin1")]);
      expect(ours).toEqual(theirs);
    }
  });

  it("gives a file only up to its limit, and a text too", () => {
    const f = form('--b\nContent-Disposition: form-data; name="file"; filename="a.pdf"\n\n12345\n--b\nContent-Disposition: form-data; name="label"\n\nÄÖÜ\n--b--')!;
    expect(formFile(f, 5, "file")).toMatchObject({ name: "a.pdf" });
    expect(() => formFile(f, 4, "file")).toThrow(expect.objectContaining({ status: 413 }));
    expect([formFile(f, 5, "label"), formFile(f, 5, "none"), formText(f, "none")]).toEqual([null, null, undefined]);
    expect(formText(f, "label", 3)).toBe("ÄÖÜ");
    expect(() => formText(f, "label", 2)).toThrow(expect.objectContaining({ status: 400 }));
  });
});
