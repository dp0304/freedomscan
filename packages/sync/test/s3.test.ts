import { describe, expect, it } from "vitest";
import { isSyncError } from "../src/errors.ts";
import { S3Provider } from "../src/providers/s3.ts";
import { signV4 } from "../src/providers/sigv4.ts";
import { base64Encode } from "../src/util/bytes.ts";
import { md5 } from "../src/util/hash.ts";
import { empty, fast, mockFetch, xml } from "./mock-fetch.ts";

const creds = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
const now = () => new Date("2026-12-21T10:00:00Z");
const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const listXml = (contents: string, prefixes: string, truncated = false, next = "") =>
  `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>docs</Name><IsTruncated>${truncated}</IsTruncated>${next ? `<NextContinuationToken>${next}</NextContinuationToken>` : ""}
  ${contents}${prefixes}</ListBucketResult>`;
const obj = (key: string, size: number, etag: string) =>
  `<Contents><Key>${key}</Key><LastModified>2026-12-20T01:02:03.000Z</LastModified><ETag>&quot;${etag}&quot;</ETag><Size>${size}</Size></Contents>`;

describe("S3", () => {
  it("lists with ListObjectsV2 (virtual-hosted URL, signed headers, pagination)", async () => {
    const { fetch, calls } = mockFetch((req) => {
      const u = new URL(req.url);
      if (!u.searchParams.get("continuation-token")) {
        return xml(200, listXml(obj("Freedomscan/a b.pdf", 10, "0cc175b9c0f1b6a831c399e269772661"), "<CommonPrefixes><Prefix>Freedomscan/住家/</Prefix></CommonPrefixes>", true, "tok+1"));
      }
      return xml(200, listXml(obj("Freedomscan/z.pdf", 5, "abc-2"), ""));
    });
    const s3 = new S3Provider({ ...creds, bucket: "docs", region: "eu-central-1", fetch, now, etagIsMd5: true, ...fast });

    const entries = await s3.list("/Freedomscan");

    const first = calls[0]!;
    expect(first.method).toBe("GET");
    expect(first.url).toBe("https://docs.s3.eu-central-1.amazonaws.com/?list-type=2&prefix=Freedomscan%2F&delimiter=%2F");
    expect(first.headers["x-amz-date"]).toBe("20261221T100000Z");
    expect(first.headers["x-amz-content-sha256"]).toBe(EMPTY);
    expect(first.headers.host).toBeUndefined();
    expect(first.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261221\/eu-central-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    // The signature is exactly what the (test-vector verified) signer produces for this request.
    const expected = await signV4({
      method: "GET",
      path: "/",
      query: [
        ["list-type", "2"],
        ["prefix", "Freedomscan/"],
        ["delimiter", "/"],
      ],
      headers: { host: "docs.s3.eu-central-1.amazonaws.com", "x-amz-date": "20261221T100000Z", "x-amz-content-sha256": EMPTY },
      payloadHash: EMPTY,
      region: "eu-central-1",
      service: "s3",
      credentials: creds,
    });
    expect(first.headers.authorization).toBe(expected.authorization);
    expect(new URL(calls[1]!.url).searchParams.get("continuation-token")).toBe("tok+1");
    expect(entries.map((e) => [e.kind, e.path])).toEqual([
      ["folder", "/Freedomscan/住家"],
      ["file", "/Freedomscan/a b.pdf"],
      ["file", "/Freedomscan/z.pdf"],
    ]);
    expect(entries[1]).toMatchObject({ size: 10, etag: '"0cc175b9c0f1b6a831c399e269772661"', contentHash: "md5:0cc175b9c0f1b6a831c399e269772661", modifiedAt: "2026-12-20T01:02:03.000Z" });
    expect(entries[2]!.contentHash).toBeUndefined(); // multipart ETag is not an MD5
  });

  it("PUT sends Content-MD5, conditional headers and returns the ETag (path-style custom endpoint)", async () => {
    const { fetch, calls } = mockFetch(() => empty(200, { etag: '"e1"' }));
    const s3 = new S3Provider({ ...creds, bucket: "docs", endpoint: "https://minio.local:9000", prefix: "u/alice", fetch, now, ...fast });
    const bytes = new TextEncoder().encode("%PDF-1.7");
    const e = await s3.write("/Freedomscan/租約.pdf", bytes, { ifNoneMatch: "*", contentType: "application/pdf" });
    const put = calls[0]!;
    expect(put.method).toBe("PUT");
    expect(put.url).toBe("https://minio.local:9000/docs/u/alice/Freedomscan/%E7%A7%9F%E7%B4%84.pdf");
    expect(put.headers["content-md5"]).toBe(base64Encode(md5(bytes)));
    expect(put.headers["if-none-match"]).toBe("*");
    expect(put.headers.authorization).toContain("SignedHeaders=content-md5;content-type;host;if-none-match;x-amz-content-sha256;x-amz-date");
    expect(e).toMatchObject({ id: "/Freedomscan/租約.pdf", path: "/Freedomscan/租約.pdf", kind: "file", size: 8, etag: '"e1"' });
  });

  it("move = HEAD target, HEAD source, CopyObject, DeleteObject; existing target → conflict", async () => {
    const { fetch, calls } = mockFetch((req) => {
      const key = decodeURIComponent(new URL(req.url).pathname);
      if (req.method === "HEAD") return key === "/a.pdf" || key === "/taken.pdf" ? empty(200, { "content-length": "3", etag: '"x"' }) : empty(404);
      if (req.method === "GET") return xml(200, listXml("", ""));
      if (req.method === "PUT") return xml(200, `<CopyObjectResult><LastModified>2026-12-21T10:00:00.000Z</LastModified><ETag>"x"</ETag></CopyObjectResult>`);
      return empty(204);
    });
    const s3 = new S3Provider({ ...creds, bucket: "docs", fetch, now, ...fast });
    const moved = await s3.move("/a.pdf", "/Home/b c.pdf");
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.url).toBe("https://docs.s3.us-east-1.amazonaws.com/Home/b%20c.pdf");
    expect(put.headers["x-amz-copy-source"]).toBe("/docs/a.pdf");
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: "https://docs.s3.us-east-1.amazonaws.com/a.pdf" });
    expect(moved).toMatchObject({ path: "/Home/b c.pdf", size: 3, etag: '"x"' });
    expect(isSyncError(await s3.move("/a.pdf", "/taken.pdf").catch((e) => e), "conflict")).toBe(true);
  });

  it("maps S3 error codes (also a 200 <Error> from CopyObject)", async () => {
    let body = "";
    let status = 403;
    const { fetch } = mockFetch((req) => {
      if (req.method === "HEAD") return new URL(req.url).pathname === "/a.pdf" ? empty(200, { "content-length": "1" }) : empty(404);
      if (req.method === "GET" && new URL(req.url).searchParams.has("list-type")) return xml(200, listXml("", ""));
      return xml(status, body);
    });
    const s3 = new S3Provider({ ...creds, bucket: "docs", fetch, now, ...fast });
    const err = (code: string) => `<Error><Code>${code}</Code><Message>m</Message></Error>`;
    body = err("SignatureDoesNotMatch");
    expect(isSyncError(await s3.read("/a.pdf").catch((e) => e), "auth_expired")).toBe(true);
    body = err("AccessDenied");
    expect(isSyncError(await s3.read("/a.pdf").catch((e) => e), "forbidden")).toBe(true);
    status = 404;
    body = err("NoSuchKey");
    expect(isSyncError(await s3.read("/a.pdf").catch((e) => e), "not_found")).toBe(true);
    status = 412;
    body = err("PreconditionFailed");
    expect(isSyncError(await s3.write("/a.pdf", new Uint8Array([1]), { ifMatch: '"x"' }).catch((e) => e), "conflict")).toBe(true);
    status = 200;
    body = err("InternalError");
    expect(isSyncError(await s3.copy("/a.pdf", "/b.pdf").catch((e) => e), "server")).toBe(true);
  });

  it("change feed walks all keys once and synthesizes folders", async () => {
    const { fetch, calls } = mockFetch(() => xml(200, listXml(obj("F/x/a.pdf", 1, "1") + obj("F/b.pdf", 1, "2") + obj("F/empty/", 0, "3"), "")));
    const s3 = new S3Provider({ ...creds, bucket: "docs", root: "/F", fetch, now, ...fast });
    const cs = await s3.changes(null);
    expect(new URL(calls[0]!.url).searchParams.get("delimiter")).toBeNull();
    expect(cs.full).toBe(true);
    expect(cs.changes.map((c) => (c.type === "upsert" ? `${c.entry.kind}:${c.entry.path}` : "")).sort()).toEqual([
      "file:/F/b.pdf",
      "file:/F/x/a.pdf",
      "folder:/F/empty",
      "folder:/F/x",
    ]);
  });
});
