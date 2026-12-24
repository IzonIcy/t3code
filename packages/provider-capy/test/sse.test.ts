import { describe, expect, it } from "vite-plus/test";

import { SseParser } from "../src/sse.ts";

describe("SseParser", () => {
  it("parses named events with multi-line data", () => {
    const parser = new SseParser();
    const events = parser.push('event: assistant\ndata: {"a":1}\ndata: {"b":2}\n\n');

    expect(events).toEqual([{ event: "assistant", data: '{"a":1}\n{"b":2}', id: undefined }]);
  });

  it("handles CRLF line endings and comments", () => {
    const parser = new SseParser();
    const events = parser.push(":keepalive\r\nevent: turn\r\ndata: {}\r\n\r\n");

    expect(events).toEqual([{ event: "turn", data: "{}", id: undefined }]);
  });

  it("carries an event id and defaults the event name to message", () => {
    const parser = new SseParser();
    const events = parser.push("id: 42\ndata: hello\n\n");

    expect(events).toEqual([{ event: "message", data: "hello", id: "42" }]);
  });

  it("buffers split chunks across pushes", () => {
    const parser = new SseParser();
    expect(parser.push("event: assistant\nda")).toEqual([]);
    expect(parser.push('ta: {"text":"hi"}\n\n')).toEqual([
      { event: "assistant", data: '{"text":"hi"}', id: undefined },
    ]);
  });

  it("flushes a trailing event without a final blank line", () => {
    const parser = new SseParser();
    parser.push("event: status\ndata: {}\n");
    expect(parser.end()).toEqual([{ event: "status", data: "{}", id: undefined }]);
  });
});
