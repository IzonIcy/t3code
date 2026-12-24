# Capy

Capy is an agent platform. T3 Code runs it through the ACP provider in
[`packages/provider-capy`](../../packages/provider-capy), which starts one Capy thread per T3 session
and streams its turns back into the conversation.

Because Capy runs the agent on its own side, the provider is a conversation bridge, not a model
endpoint: Capy chooses the tools, and its thread edits files in the checkout you opened.

## Before you start

- A Capy account and an API key from [Capy's API settings](https://capy.ai/settings/api).
- The Capy desktop app or `capy dock` running, with this computer paired as a device. Threads on a
  paired device have no machine-time charge; threads on Capy's cloud machines do.
- The device's id. Capy's API can target a device but does not list devices, so copy the id from the
  paired device in Capy's device settings.

## Add the provider

1. Open **Settings → Providers → Add provider**, then **Show more**.
2. Select **Local ACP command**.
3. Set the executable to `packages/provider-capy/bin/capy-acp` and leave the arguments empty.
4. Add `CAPY_API_KEY` and `CAPY_DEVICE_ID` under the instance's environment overrides.
5. Pick **Capy** in the model picker. Its models come from your account's own catalog.

| Variable                  | Required | Purpose                                                                       |
| ------------------------- | -------- | ----------------------------------------------------------------------------- |
| `CAPY_API_KEY`            | Yes      | API key from Capy's API settings.                                             |
| `CAPY_DEVICE_ID`          | Yes      | The paired computer. Without it the provider refuses to start.                |
| `CAPY_PROJECT_ID`         | No       | Project the threads join. Without it Capy checks out no repositories.         |
| `CAPY_MODEL_ID`           | No       | Defaults to `particle/particle-1`, the free model.                            |
| `CAPY_REASONING_MODE`     | No       | One of `none`, `instant`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. |
| `CAPY_REQUEST_TIMEOUT_MS` | No       | Timeout for non-stream requests. Defaults to `30000`.                         |

## Free models

The provider offers only models Capy documents at $0.00 input and output and allows from
API-created turns. Today that is Particle-1.

The free-with-ads versions of DeepSeek V4.1 Flash and GLM-5.3-Flash do not appear, because Capy
runs those only from its own web and desktop apps. Their paid versions are not offered either. If
Capy ever starts a different model than the free one requested, the provider interrupts the thread
and fails the turn instead of letting a billable model run.

## What works and what does not

- **Works:** conversations, streaming text, tool call display, model switching between free models,
  stopping a turn, and the thread's project checkout.
- **Does not work:** images or audio in a prompt, checkpoints that rewind the Capy conversation, and
  importing or listing native Capy sessions. Capy reports the tool calls it runs, but T3 does not
  execute or stop them.
