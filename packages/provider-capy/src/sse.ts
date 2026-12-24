export interface SseEvent {
  readonly event: string;
  readonly data: string;
  readonly id: string | undefined;
}

const DEFAULT_EVENT = "message";

/**
 * Incremental Server-Sent Events parser. Feed it decoded text chunks; it
 * returns the events each chunk completed. Field parsing follows the
 * `text/event-stream` grammar: CR, LF, and CRLF line endings, multi-line
 * `data`, comments, and a leading space after the colon.
 */
export class SseParser {
  #buffer = "";
  #event: string | undefined;
  #data: Array<string> = [];
  #id: string | undefined;

  push(chunk: string): ReadonlyArray<SseEvent> {
    this.#buffer += chunk;
    const events: Array<SseEvent> = [];

    for (;;) {
      const lineEnd = findLineEnd(this.#buffer);
      if (lineEnd === undefined) break;
      const line = this.#buffer.slice(0, lineEnd.index);
      this.#buffer = this.#buffer.slice(lineEnd.index + lineEnd.length);
      const event = this.#consumeLine(line);
      if (event !== undefined) events.push(event);
    }

    return events;
  }

  end(): ReadonlyArray<SseEvent> {
    const events: Array<SseEvent> = [];
    if (this.#buffer.length > 0) {
      const line = this.#buffer;
      this.#buffer = "";
      const event = this.#consumeLine(line);
      if (event !== undefined) events.push(event);
    }
    const pending = this.#dispatch();
    if (pending !== undefined) events.push(pending);
    return events;
  }

  #consumeLine(line: string): SseEvent | undefined {
    if (line === "") return this.#dispatch();
    if (line.startsWith(":")) return undefined;

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    switch (field) {
      case "event":
        this.#event = value;
        break;
      case "data":
        this.#data.push(value);
        break;
      case "id":
        if (!value.includes("\u0000")) this.#id = value;
        break;
      default:
        break;
    }
    return undefined;
  }

  #dispatch(): SseEvent | undefined {
    if (this.#data.length === 0) {
      this.#event = undefined;
      this.#id = undefined;
      return undefined;
    }
    const event: SseEvent = {
      event: this.#event ?? DEFAULT_EVENT,
      data: this.#data.join("\n"),
      id: this.#id,
    };
    this.#event = undefined;
    this.#data = [];
    this.#id = undefined;
    return event;
  }
}

const findLineEnd = (
  buffer: string,
): { readonly index: number; readonly length: number } | undefined => {
  for (let index = 0; index < buffer.length; index += 1) {
    const character = buffer[index];
    if (character === "\n") return { index, length: 1 };
    if (character === "\r") {
      return { index, length: buffer[index + 1] === "\n" ? 2 : 1 };
    }
  }
  return undefined;
};
