import { createParser } from "eventsource-parser";
import { describe, expect, it } from "vitest";
import { IdOnlyFrames } from "./id-only.js";

/** Scans `chunks` in turn with one scanner; the frames found in each. */
function scan(...chunks: string[]) {
  const s = new IdOnlyFrames();
  return chunks.map((c) => s.scan(c));
}

describe("IdOnlyFrames", () => {
  it("reports a frame with an id and no data, with the offset just past it", () => {
    expect(scan("id: a\n\n")).toEqual([[{ id: "a", end: 7 }]]);
  });

  it("ignores a frame with a data line, however it is spelled", () => {
    expect(scan("id: a\ndata: x\n\n", "id: a\ndata\n\n", "id: a\ndata:\n\n")).toEqual([[], [], []]);
  });

  it("finds each one among other frames, in order", () => {
    const text = ": connected\n\nid: a\n\nevent: schema\ndata: {}\n\nid: b\nevent: x\n\n";
    const found = scan(text)[0];
    expect(found.map((f) => f.id)).toEqual(["a", "b"]);
    expect(text.slice(0, found[0].end)).toBe(": connected\n\nid: a\n\n");
    expect(found[1].end).toBe(text.length);
  });

  it("reads the value as the parser does", () => {
    expect(scan("id:a\n\n")[0][0].id).toBe("a");
    expect(scan("id:  a\n\n")[0][0].id).toBe(" a");
    expect(scan("id: a\nid: b\n\n")[0][0].id).toBe("b");
    // A NUL makes the line ignored, keeping the earlier id.
    expect(scan("id: a\nid: b\0c\n\n")[0][0].id).toBe("a");
    // An empty id is no resume point.
    expect(scan("id\n\n", "id: \n\n")).toEqual([[], []]);
    // `ids:` is another field.
    expect(scan("ids: a\n\n")).toEqual([[]]);
  });

  it("ends lines at CRLF, LF and CR alike", () => {
    expect(scan("id: a\r\n\r\n")).toEqual([[{ id: "a", end: 9 }]]);
    expect(scan("id: a\r\r")).toEqual([[{ id: "a", end: 7 }]]);
    expect(scan("id: a\r\n\n")).toEqual([[{ id: "a", end: 8 }]]);
  });

  it("joins a line and a CRLF split across chunks", () => {
    expect(scan("i", "d: a", "\r", "\n", "\r\n")).toEqual([[], [], [], [], [{ id: "a", end: 2 }]]);
    // An empty chunk, from the decoder holding a partial character, ends no CRLF.
    expect(scan("id: a\r", "", "\n\n")).toEqual([[], [], [{ id: "a", end: 2 }]]);
    // A CR at the end of one chunk and a CR opening the next are two line ends.
    expect(scan("id: a\r", "\rdata: x\n\n")).toEqual([[], [{ id: "a", end: 1 }]]);
  });

  it("gives no resume point for an id too long to keep, nor holds a long data line", () => {
    const long = "x".repeat(5000);
    expect(scan(`id: ${long}\n\n`)).toEqual([[]]);
    expect(scan(`id: a\nid: ${long.slice(0, 600)}`, `${long.slice(0, 600)}\n\n`)).toEqual([[], []]);
    expect(scan(`id: a\ndata: ${long}`, `${long}\n\nid: b\n\n`)).toEqual([
      [],
      [{ id: "b", end: long.length + 9 }],
    ]);
  });

  // Against the parser itself: random frames, line ends and chunk cuts, fed
  // the way the transport feeds them, must come out in the order they went in.
  it("keeps every frame in its place among the parser's events", () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let round = 0; round < 200; round++) {
      const want: string[] = [];
      let text = "";
      for (let i = 0; i < 12; i++) {
        const eol = ["\n", "\r\n", "\r"][rand(3)];
        const id = rand(4) === 0 ? "" : `i${round}-${i}`;
        const lines = [rand(3) === 0 ? ": comment" : "", id ? `id: ${id}` : ""];
        const data = rand(2) === 0;
        if (data) lines.push(`data: d${i}`);
        if (rand(3) === 0) lines.push("event: e");
        text += lines.filter((l) => l !== "").join(eol) + eol + eol;
        if (data) want.push(`E:${id}`);
        else if (id) want.push(`R:${id}`);
      }
      const got: string[] = [];
      const parser = createParser({ onEvent: (m) => got.push(`E:${m.id ?? ""}`) });
      const ids = new IdOnlyFrames();
      for (let at = 0; at < text.length; ) {
        const chunk = text.slice(at, at + 1 + rand(9));
        at += chunk.length;
        let fed = 0;
        for (const f of ids.scan(chunk)) {
          parser.feed(chunk.slice(fed, f.end));
          fed = f.end;
          got.push(`R:${f.id}`);
        }
        parser.feed(chunk.slice(fed));
      }
      // A trailing CR may still be held back, waiting to see if an LF follows.
      parser.feed("\n");
      expect(got).toEqual(want);
    }
  });
});
