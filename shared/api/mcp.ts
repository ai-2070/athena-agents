// MCP servers and the engines' own setup (server/api/mcp.ts): the servers agents can use, ready-made ones, importing
// one from a Claude config, testing one, the dashboard's own bridge, and setting up Codex, Hermes, pi and OpenClaw
// (installing, signing in, giving them the dashboard's tools, their profiles and agents).
import { oc, type } from '@orpc/contract';
import { openapi } from '@orpc/openapi';
import { z } from 'zod';
import type {
  BrainToolGrant,
  BridgeServerConfig,
  CodexResetResult,
  EngineStatus,
  HermesProfile,
  McpOverview,
  McpServerConfig,
  OpenClawAgent,
} from '../types.ts';

const pairs = (field: string) =>
  z.record(z.string(), z.string(), { error: `${field} must be names and values.` }).optional();
const notes = {
  label: z.string({ error: 'The label must be text.' }).optional(),
  useFor: z.string({ error: '"Use for" must be text.' }).optional(),
};
const message = type<{ message: string }>();

export const mcp = {
  list: oc.meta(openapi({ method: 'GET', path: '/mcp' })).output(type<McpOverview>()),
  /** The bridge's config with its token, to copy into another MCP client. */
  bridge: oc.meta(openapi({ method: 'POST', path: '/mcp-bridge' })).output(type<BridgeServerConfig>()),
  /** Adds or changes a server. args may be one string. from: the name it had, to rename it (it stays on every agent
   *  and team that has it). */
  save: oc
    .meta(openapi({ method: 'POST', path: '/mcp' }))
    .input(
      z.object({
        name: z.string({ error: 'Give the server a name.' }),
        from: z.string({ error: 'The old name must be text.' }).optional(),
        type: z.string().optional(),
        command: z.string({ error: 'The command must be text.' }).optional(),
        args: z.union([z.array(z.string()), z.string()], { error: 'The arguments must be text.' }).optional(),
        env: pairs('env'),
        url: z.string({ error: 'The address must be text.' }).optional(),
        headers: pairs('headers'),
        description: z.string().optional(),
        enabled: z.boolean({ error: 'enabled must be true or false.' }).optional(),
        kind: z.string().optional(),
        ...notes,
      }),
    )
    .output(type<McpServerConfig>()),
  /** Removes it, and takes it off every agent and team that had it. */
  remove: oc
    .meta(openapi({ method: 'DELETE', path: '/mcp/{name}' }))
    .input(z.object({ name: z.string() }))
    .output(type<{ ok: true }>()),
  /** The tools you let the Brain use without asking (Always allow in Needs you). */
  brainGrants: oc
    .meta(openapi({ method: 'GET', path: '/brain-tools/allowed' }))
    .output(type<{ allowed: BrainToolGrant[] }>()),
  /** Takes Always allow back: the Brain asks for that tool again. */
  forgetBrainGrant: oc
    .meta(openapi({ method: 'POST', path: '/brain-tools/allowed/forget' }))
    .input(
      z.object({
        server: z.string({ error: 'Say which server.' }),
        tool: z.string({ error: 'The tool must be text.' }).optional(),
      }),
    )
    .output(type<{ allowed: BrainToolGrant[] }>()),
  /** Starts it and lists its tools. */
  test: oc
    .meta(openapi({ method: 'POST', path: '/mcp/{name}/test' }))
    .input(z.object({ name: z.string() }))
    .output(type<{ tools: { name: string; description: string }[] }>()),
  /** A ready-made server; another copy of a service needs a label. others: the label and "use for" of the copies
   *  already there. */
  addPreset: oc
    .meta(openapi({ method: 'POST', path: '/mcp-preset' }))
    .input(
      z.object({
        name: z.string({ error: 'Unknown preset' }),
        ...notes,
        others: z.record(z.string(), z.object(notes)).optional(),
      }),
    )
    .output(type<{ name: string; server: McpServerConfig }>()),
  /** One a Claude config has (name and source as GET /api/mcp lists it). */
  import: oc
    .meta(openapi({ method: 'POST', path: '/mcp-import' }))
    .input(z.object({ name: z.string(), source: z.string() }))
    .output(type<McpServerConfig>()),
};

export const engines = {
  hermesProfiles: oc.meta(openapi({ method: 'GET', path: '/hermes/profiles' })).output(type<HermesProfile[]>()),
  /** Gives Hermes the dashboard's tools (hermes mcp add dashboard). */
  hermesBridge: oc.meta(openapi({ method: 'POST', path: '/hermes/add-bridge' })).output(message),
  /** Gives pi and oh-my-pi (flavor: only one of them) the dashboard's tools, in their own mcp.json. */
  piBridge: oc
    .meta(openapi({ method: 'POST', path: '/pi/add-bridge' }))
    .input(z.object({ flavor: z.enum(['pi', 'omp']).optional() }))
    .output(type<{ message: string; files: string[] }>()),
  openclawAgents: oc.meta(openapi({ method: 'GET', path: '/openclaw/agents' })).output(type<OpenClawAgent[]>()),
  /** Installs the Codex CLI (npm), then it needs signing in. */
  codexInstall: oc.meta(openapi({ method: 'POST', path: '/codex/install' })).output(message),
  /** Looks again whether Codex is installed and signed in. */
  codexRefresh: oc.meta(openapi({ method: 'POST', path: '/codex/refresh' })).output(type<EngineStatus['codex']>()),
  /** Uses one free Codex limit reset (the one that runs out first, unless one is named). */
  codexReset: oc
    .meta(openapi({ method: 'POST', path: '/codex/reset' }))
    .input(z.object({ creditId: z.string().nullable().optional() }))
    .output(type<CodexResetResult>()),
};
