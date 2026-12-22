# buffer-post-gate

`scripts/hooks/buffer-post-gate.mjs` is a PreToolUse hook (BUFFERGATE1217). A Buffer post goes out only as a post timed
for later, or as a draft. Nothing is published, queued or deleted by an agent.

## Why

Buffer's MCP server writes to live company pages. Its `create_post` takes an optional `mode` whose default is
`addToQueue`, so a call that forgets one field puts the post into the next free slot. `shareNow` publishes at once, and
`edit_post` accepts the same values.

## What passes

| Call | Passes when |
|---|---|
| `create_post`, `edit_post` | `mode=customScheduled`, `schedulingType=automatic`, and `dueAt` a full date and time with an offset, at least 10 minutes ahead |
| `create_post`, `edit_post` | `saveToDraft=true`, and `mode` absent, `addToQueue` or `customScheduled` |
| reading tools (account, channels, posts, metrics, ideas, assets, templates) | always |
| everything else on a Buffer server: `delete_post`, template writes, uploads, `create_idea`, any unknown tool | never |

- An edit has to restate the time, because the gate cannot see the stored one.
- A parameter the gate does not know is denied. If Buffer adds one, look at it and add it to `POST_FIELDS`.
- The reason names the field, never the text of the post.

## Which calls it sees

The server's name does not matter for the post tools: `.mcp.json`, a claude.ai connector and a plugin give different
prefixes. A call is judged when the server name contains "buffer" in any case, or the tool is `create_post`, `edit_post`,
`delete_post` or a post-template write on any server. The `facebook-posting` server's own `delete_post` takes `post_id`
(Buffer's takes `postId`) and is left alone.

It is registered in `.claude/settings.json` (main agent) and `templates/settings.json.template` (every sub-agent), with
the fail-closed tail of the other gates. A test pins the matcher in both files to the one in the hook.

## Limits

- On a server whose name does not contain "buffer", an unknown tool is not recognised. Name the server `buffer`.
- It covers MCP calls. Buffer's web page, GraphQL API and CLI are not covered here.
- The parameter names come from Buffer's guide (read 2026-12-17). Compare them with the live `tools/list` before the
  first use. If they differ, the gate denies; it does not let through.
- Nothing here checks the text of a post.

## Connecting Buffer: an API key in the vault, not OAuth

Not done yet. It needs the owner's approval, and the owner creates the key.

1. The owner creates a key in Buffer (Settings > API). Only these scopes, if the page offers the choice: `account:read`,
   `posts:read`, `posts:write`. Buffer's guide lists them; whether the page lets one pick them is not checked.
2. The key goes into the vault on the dashboard, not into a message or a file.
3. One sub-agent gets a remote server named `buffer` with `https://mcp.buffer.com/mcp`. The key is bound to its
   `Authorization` header. The server list then holds only the vault id: `scripts/vault-headers-helper.sh` adds the header
   when Claude Code connects (`src/web/vault-bindings.ts`, `headerName`). Claude Code runs that helper only in a project
   directory whose trust dialog was accepted; without it the server connects with no key and fails.

Why a key:

- An OAuth login needs a browser and a person, the first time and whenever the stored login is lost. The key does not.
- Nothing new has to be built: the vault is in use, and the header binding is in the code with tests. No server here
  uses that binding yet (2026-12-17), so this would be its first real use.
- Buffer's refresh tokens are single-use, so two sessions sharing one login could log each other out (an inference,
  not measured).
- It can be withdrawn on one page without touching anything else.

Scopes do not decide it: Claude Code can pin them for OAuth too (`oauth.scopes`).

What speaks against it: the key does not expire by itself as far as the guide says, and it reaches every channel of the
account. The gate does not choose between channels.

Not the main agent: it owns the channel plugin, and checking a server there (`claude mcp list`) takes the plugin down.

## Before the first real post

1. Compare `tools/list` with the table above.
2. Try a `create_post` without `mode`: it must be denied, and Buffer must show no new post.
3. Save one draft, find it in Buffer, and let the owner delete it.
4. Time one post for the next day and compare the time Buffer shows with the one that was meant.
