#!/usr/bin/env node
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as EffectAcpAgent from "effect-acp/agent";

import { makeCapyAgentProgram } from "./acpAgent.ts";

const debug = process.env["CAPY_ACP_DEBUG"] === "1";

const program = makeCapyAgentProgram({
  env: process.env,
  fetch: globalThis.fetch,
}).pipe(
  Effect.provide(
    EffectAcpAgent.layerStdio(
      debug
        ? {
            logIncoming: true,
            logger: (event) =>
              Effect.sync(() => {
                process.stderr.write(`[capy-acp] ${event.direction} ${event.stage}\n`);
              }),
          }
        : {},
    ),
  ),
  Effect.scoped,
  Effect.provideService(Logger.LogToStderr, true),
  Effect.provide(NodeServices.layer),
);

NodeRuntime.runMain(program);
