import { describe, expect, it } from "vitest";
import { amzDate, canonicalQuery, signV4 } from "../src/providers/sigv4.ts";
import { sha256Hex } from "../src/util/hash.ts";

// AWS SigV4 test suite (aws4_testsuite, as shipped with botocore).
const credentials = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
const base = { region: "us-east-1", service: "service", credentials };
const headers = { Host: "example.amazonaws.com", "X-Amz-Date": "20150830T123600Z" };
const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

describe("SigV4 (AWS test suite vectors)", () => {
  it("get-vanilla", async () => {
    const r = await signV4({ ...base, method: "GET", path: "/", headers, payloadHash: EMPTY });
    expect(r.canonicalRequest).toBe(
      "GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\n" + EMPTY,
    );
    expect(r.signature).toBe("5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31");
    expect(r.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });

  it("get-vanilla-query-order-key-case", async () => {
    const r = await signV4({
      ...base,
      method: "GET",
      path: "/",
      query: [
        ["Param2", "value2"],
        ["Param1", "value1"],
      ],
      headers,
      payloadHash: EMPTY,
    });
    expect(r.signature).toBe("b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500");
  });

  it("get-utf8", async () => {
    const r = await signV4({ ...base, method: "GET", path: "/ሴ", headers, payloadHash: EMPTY });
    expect(r.canonicalRequest.split("\n")[1]).toBe("/%E1%88%B4");
    expect(r.signature).toBe("8318018e0b0f223aa2bbf98705b62bb787dc9c0e678f255a891fd03141be5d85");
  });

  it("post-x-www-form-urlencoded", async () => {
    const r = await signV4({
      ...base,
      method: "POST",
      path: "/",
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
      payloadHash: await sha256Hex("Param1=value1"),
    });
    expect(r.signedHeaders).toBe("content-type;host;x-amz-date");
    expect(r.signature).toBe("ff11897932ad3f4e8b18135d722051e5ac45fc38421b1da7b9d196a0fe09473a");
  });

  it("helpers", () => {
    expect(amzDate(new Date("2015-08-30T12:36:00.123Z"))).toBe("20150830T123600Z");
    expect(canonicalQuery([["b", "a b"], ["a", "x*y"]])).toBe("a=x%2Ay&b=a%20b");
  });
});
