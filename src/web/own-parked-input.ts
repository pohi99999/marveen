// Is the text parked in this pane's input box OURS? (RENAMEPARK1219)
//
// The stuck-input watcher makes no move on a park it cannot attribute to the
// dashboard (GH #717). The injected-prompt registry is the first proof, but it
// is in-process and keeps a record for 10 minutes only.
//
// Measured 2026-12-19: after a host reboot the operating system held every
// claude start for 7 hours. The identity `/rename <name>` had been typed into
// the still empty terminals, and when the TUIs finally came up the line sat in
// 11 input boxes. Its record had expired hours before, so the watcher held all
// of them as possible human drafts.
//
// The identity command needs no record to be recognised: it is fully determined
// by the session (its own configured display name). So the second proof is an
// EXACT match against that one command. Anything else -- a /rename to another
// name, a longer line that starts with it, any other text -- proves nothing and
// stays untouched. If a person typed exactly this line and left it there,
// submitting it only gives the session the name it is configured to have.
import { BOT_NAME } from '../config.js'
import { MAIN_CHANNELS_SESSION } from './main-agent.js'
import { readAgentDisplayName } from './agent-config.js'
import { agentSessionName, identitySlashCommands } from './agent-process.js'
import { getInjectedPrompt, matchesInjectedPrompt } from './injected-prompt-registry.js'

/** The `/rename` the dashboard (or channels.sh) types into this session, or null when it types none. */
export function identityCommandForSession(session: string): string | null {
  if (session === MAIN_CHANNELS_SESSION) return identitySlashCommands(BOT_NAME)[0] ?? null
  const prefix = agentSessionName('')
  if (!session.startsWith(prefix)) return null
  const name = session.slice(prefix.length)
  if (name.length === 0) return null
  return identitySlashCommands(readAgentDisplayName(name))[0] ?? null
}

/**
 * Exact match only. A run of whitespace counts as one space, the way
 * parkedInputText() reads the box, but a space is never dropped: "/rename Ab c"
 * names another session than "/rename Abc". A name so long that the terminal
 * breaks it inside a word does not match, and stays untouched. Pure.
 */
export function matchesIdentityCommand(parked: string | null, command: string | null): boolean {
  if (parked == null || command == null) return false
  const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()
  return flat(parked) === flat(command)
}

/** The original text of the parked line when it is provably ours, else null. */
export function ownParkedText(session: string, parked: string | null): string | null {
  if (parked == null) return null
  const recorded = getInjectedPrompt(session)
  if (recorded != null && matchesInjectedPrompt(parked, recorded)) return recorded.text
  const identity = identityCommandForSession(session)
  return matchesIdentityCommand(parked, identity) ? identity : null
}
