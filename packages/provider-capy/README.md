# Capy ACP provider

Capy exposes an agent platform API: threads, messages, and Server-Sent Events. It does not expose
an OpenAI-compatible chat-completions endpoint, so Capy cannot be a model endpoint in T3 Code. It
can be a provider, because T3 Code's ACP provider class runs any executable that speaks the Agent
Client Protocol. This package is that executable. It creates one Capy thread per T3 session, sends
each turn as a Capy message, and forwards Capy's live frames as ACP session updates.

## Which models it runs

Only models that Capy documents at **$0.00 input and $0.00 output** and allows from API-created
turns:

| Model      | ID                    | Context | Notes                           |
| ---------- | --------------------- | ------- | ------------------------------- |
| Particle-1 | `particle/particle-1` | 1.05M   | $0.00 per 1M tokens, no ad gate |

The free-with-ads variants are not offered, because Capy documents that Slack, Linear, the API,
the CLI, and automations cannot run them. Their paid IDs are also not offered. The provider never
falls back to another model: if Capy starts a different model than the free one requested, the
provider interrupts the thread and fails the turn.

## Why a device id is required

A thread on a Capy cloud machine bills machine time. A thread on your own paired computer does not.
The public API can target a device, but it cannot create a thread with no machine attached, so this
provider refuses to start without `CAPY_DEVICE_ID`. That keeps an accidental cloud thread from
spending money.

The Capy API does not list devices, so copy the id from your paired device in Capy's device
settings.

## Settings

Set these as environment overrides on the provider instance in **Settings → Providers**:

| Variable                  | Required | Default                      | Purpose                                                                    |
| ------------------------- | -------- | ---------------------------- | -------------------------------------------------------------------------- |
| `CAPY_API_KEY`            | yes      |                              | Capy API key from `capy.ai/settings/api`                                   |
| `CAPY_DEVICE_ID`          | yes      |                              | Paired computer whose machine time is free                                 |
| `CAPY_PROJECT_ID`         | no       |                              | Capy project the threads join; without it, no repositories are checked out |
| `CAPY_MODEL_ID`           | no       | `particle/particle-1`        | Must be a verified free model                                              |
| `CAPY_REASONING_MODE`     | no       | Capy default                 | `none`, `instant`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`      |
| `CAPY_API_BASE_URL`       | no       | `https://api.capy.ai/api/v1` | Only for a test server                                                     |
| `CAPY_REQUEST_TIMEOUT_MS` | no       | `30000`                      | Non-stream request timeout                                                 |
| `CAPY_ACP_DEBUG`          | no       |                              | `1` logs ACP inbound events to stderr                                      |

## Add it to T3 Code

1. **Settings → Providers → Add provider → Show more → Local ACP command**.
2. Executable: `packages/provider-capy/bin/capy-acp`.
3. Add the environment overrides above.
4. The Capy provider appears with a model picker containing the free models Capy reports for the
   key.

## Limitations

- Text prompts only. Images and audio in a prompt are ignored.
- Capy owns the tool loop. T3 shows the tool calls Capy reports, but does not run them, and
  checkpoints cannot rewind a Capy conversation.
- Sessions are not imported or resumed natively; a T3 thread keeps its Capy thread id for the life
  of the session.
- The provider runs only while your Capy desktop app or `capy dock` is online.

## Tests

```bash
cd packages/provider-capy
pnpm test
```

The suite covers SSE parsing, free-model filtering, configuration guards, the HTTP client, turn
mapping, and an end-to-end ACP session against a mock Capy server. It never calls the real API.
