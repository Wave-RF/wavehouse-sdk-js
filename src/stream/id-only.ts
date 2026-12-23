const LF = 10;
const CR = 13;
const SPACE = 32;

/**
 * The most of one line kept across chunks: enough to tell its field and hold
 * an id, never a whole data line. An `id:` line longer than this gives no
 * resume point, which only costs a repeated replay.
 */
const MAX_LINE = 1024;

/** A frame with an id and no data line: its id, and the offset in the chunk just past its end. */
export interface IdOnlyFrame {
  id: string;
  end: number;
}

/**
 * Finds the frames that carry an `id:` and no `data:` line. The server sends a
 * stream's resume point in one, and `eventsource-parser` 3 dispatches nothing
 * for a frame without data, so its id would be lost.
 *
 * It reads the same decoded text the parser does, by the same rules: a line
 * ends at CRLF, LF or CR, a blank line ends a frame, an id with a NUL is
 * ignored. It reports where each such frame ends in the chunk, so the caller
 * can feed the parser up to there first and take the id in its place among
 * the events.
 */
export class IdOnlyFrames {
  /** The current line so far, at most `MAX_LINE` characters of it. */
  private _line = "";
  /** The current line ran past `MAX_LINE`. */
  private _long = false;
  /** The last chunk ended on a CR, so an LF opening this one ends no line. */
  private _cr = false;
  /** The current frame has a data line. */
  private _data = false;
  /** The current frame's id; empty for none, or for one that can't be used. */
  private _id = "";

  /** The frames with an id and no data that end in `chunk`, in order. */
  scan(chunk: string): IdOnlyFrame[] {
    const found: IdOnlyFrame[] = [];
    // The decoder returns "" while it holds a partial character; that ends no CRLF.
    if (chunk === "") return found;
    let start = this._cr && chunk.charCodeAt(0) === LF ? 1 : 0;
    this._cr = false;
    // Each searched once per chunk rather than per line, so a chunk of many
    // short lines with no CR stays linear.
    let lf = chunk.indexOf("\n", start);
    let cr = chunk.indexOf("\r", start);
    while (start < chunk.length) {
      if (lf !== -1 && lf < start) lf = chunk.indexOf("\n", start);
      if (cr !== -1 && cr < start) cr = chunk.indexOf("\r", start);
      const end = cr === -1 ? lf : lf === -1 ? cr : Math.min(cr, lf);
      if (end === -1) {
        this._keep(chunk, start, chunk.length);
        break;
      }
      this._keep(chunk, start, end);
      start = end + 1;
      if (chunk.charCodeAt(end) === CR) {
        if (start === chunk.length) this._cr = true;
        else if (chunk.charCodeAt(start) === LF) start++;
      }
      const id = this._endLine();
      if (id) found.push({ id, end: start });
    }
    return found;
  }

  private _keep(chunk: string, from: number, to: number): void {
    const room = MAX_LINE - this._line.length;
    if (to - from > room) this._long = true;
    if (room > 0) this._line += chunk.slice(from, Math.min(to, from + room));
  }

  /** Read the line just ended; at the end of a frame with an id and no data, its id. */
  private _endLine(): string | undefined {
    const line = this._line;
    const long = this._long;
    this._line = "";
    this._long = false;
    if (line === "") {
      const id = this._data ? "" : this._id;
      this._data = false;
      this._id = "";
      return id || undefined;
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    if (field === "data") {
      this._data = true;
    } else if (field === "id") {
      const value =
        colon === -1 ? "" : line.slice(colon + (line.charCodeAt(colon + 1) === SPACE ? 2 : 1));
      if (long) this._id = "";
      else if (!value.includes("\0")) this._id = value;
    }
    return undefined;
  }
}
