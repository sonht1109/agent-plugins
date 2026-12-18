// Sample Claude Code input for preview and doctor. All values are fake.

export function sampleInput(cwd = process.cwd(), now = Date.now()) {
  return {
    session_id: "00000000-0000-4000-8000-000000000000",
    session_name: "sample session",
    version: "2.1.340",
    cwd,
    workspace: { current_dir: cwd, project_dir: cwd },
    model: { id: "claude-opus-5-5", display_name: "Opus 5.5" },
    effort: { level: "high" },
    output_style: { name: "default" },
    context_window: {
      total_input_tokens: 45200,
      total_output_tokens: 1200,
      context_window_size: 200000,
      used_percentage: 22.6,
      remaining_percentage: 77.4,
      current_usage: {
        input_tokens: 200,
        output_tokens: 1200,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 45000,
      },
    },
    prompt_cache: {
      warm: true,
      caching_observed: true,
      hit_ratio: 0.91,
    },
    cost: {
      total_cost_usd: 0.4321,
      total_duration_ms: 3_900_000,
      total_api_duration_ms: 1_200_000,
      total_lines_added: 12,
      total_lines_removed: 3,
    },
    rate_limits: {
      five_hour: { used_percentage: 42, resets_at: Math.floor(now / 1000) + 7800 },
      seven_day: { used_percentage: 18, resets_at: Math.floor(now / 1000) + 3 * 86400 },
    },
  };
}

// A Codex CLI StatuslineState for preview. Session input includes cached tokens.
export function sampleCodexInput(cwd = process.cwd(), now = Date.now()) {
  return {
    app: { cli_version: "0.179.0", display_mode: "standard", ui_extensions_version: 1 },
    config: { statusline_items: [] },
    thread: {
      id: "00000000-0000-4000-8000-000000000001",
      name: "sample thread",
      agent: { state: "ready" },
      workspace: { cwd },
      model: { display_name: "gpt-5.5", provider: "openai", reasoning_level: "high" },
      usage: {
        context: { used_tokens: 45000, context_window_size: 200000, used_percentage: 22.5 },
        total: {
          total_input_tokens: 100000,
          cache_read_input_tokens: 80000,
          cache_write_input_tokens: 5000,
          other_input_tokens: 15000,
          output_tokens: 1200,
        },
        cost: { total_cost_usd: 0.4321 },
      },
    },
    account: {
      rate_limits: [
        {
          limit_id: "codex",
          limit_name: null,
          primary_limit: { used_percent: 42, window_minutes: 300, resets_at: Math.floor(now / 1000) + 7800 },
          secondary_limit: { used_percent: 18, window_minutes: 10080, resets_at: Math.floor(now / 1000) + 259200 },
        },
      ],
    },
  };
}
