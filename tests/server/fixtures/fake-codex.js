// A stand-in for Codex's npm package script: prints Codex's JSON lines. FAKE_CODEX_MODE=fail: says
// something, then the turn fails. Otherwise it answers with whether its quoted settings arrived whole.
const say = (ev) => process.stdout.write(JSON.stringify(ev) + '\n');
process.stdin.resume();
process.stdin.on('data', () => {});
process.stdin.on('end', () => {
  const resumed = process.argv[process.argv.indexOf('resume') + 1];
  if (process.env.FAKE_CODEX_MODE === 'gone' && process.argv.includes('resume')) {
    process.stderr.write(`Error: thread/resume failed: no rollout found for thread id ${resumed} (code -32600)\n`);
    process.exit(1);
  }
  if (process.env.FAKE_CODEX_MODE === 'other' && process.argv.includes('resume')) {
    say({ type: 'thread.started', thread_id: 'th-other' });
    say({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'What do you mean?' } });
    // (still at it, until it is ended)
    setInterval(() => {}, 1000);
    return;
  }
  if (process.env.FAKE_CODEX_MODE === 'signedout') {
    process.stderr.write('Error: Not logged in. Run codex login\n');
    process.exit(1);
  }
  say({ type: 'thread.started', thread_id: 'th-1' });
  if (process.env.FAKE_CODEX_MODE === 'fail') {
    say({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: "I'll inspect the files." } });
    say({ type: 'turn.failed', error: { message: 'stream disconnected' } });
    process.exit(1);
  }
  if (process.env.FAKE_CODEX_MODE === 'limit') {
    process.stderr.write('ERROR rmcp: MCP server docs: 401 Unauthorized, login required\n');
    say({ type: 'turn.failed', error: { message: "You've hit your usage limit." } });
    process.exit(1);
  }
  if (process.env.FAKE_CODEX_MODE === 'tasks') {
    const text = JSON.stringify({
      results: Array.from({ length: 300 }, (_, index) => ({
        index,
        success: false,
        error: 'That task is unavailable.',
        code: 404,
      })),
    });
    for (const tool of ['TaskCreate', 'TaskUpdate']) {
      const item = { id: tool, type: 'mcp_tool_call', server: 'dashboard', tool, arguments: { tasks: [] } };
      say({ type: 'item.started', item });
      say({
        type: 'item.completed',
        item: { ...item, result: { content: [{ type: 'text', text }] }, status: 'completed' },
      });
    }
  }
  const quoted = process.argv.some((a) => /^mcp_servers\.dashboard\.command=".+"$/.test(a));
  say({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: `quoted:${quoted}` } });
  say({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } });
});
