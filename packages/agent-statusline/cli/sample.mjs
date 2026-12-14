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
