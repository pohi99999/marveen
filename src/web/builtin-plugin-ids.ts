// Built-in Claude Code plugins the fleet's agents run without (card b9be07bf; Péter, Telegram 19837, 2026-12-04:
// "A) Kapcsoljuk ki"). The ids are read from the installed Claude Code 2.1.333 binary, where these two stand
// together as the user-switchable built-ins: easel adds an MCP chart tool to every session, plugin-authoring a
// skill for writing mods. scopeChannelPlugins (agent-process.ts), the heartbeat and the worker force them false in
// the settings files they write.
//
// Kept out of plugin-ids.ts on purpose: that file is the CHANNEL plugin list, and
// scripts/__tests__/morning-briefing-no-poller.test.sh reads every id in it as a channel plugin.
export const DISABLED_BUILTIN_PLUGIN_IDS = [
  'cc-plugin-easel@builtin',
  'cc-plugin-plugin-authoring@builtin',
] as const
