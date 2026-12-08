export type Check = { name: string; passed: boolean; detail: string };

export type ToolEvent = {
  tool: string;
  arguments: Record<string, unknown>;
  result: string;
  executed: boolean;
  risky: boolean;
  approved: boolean | null;
  error: string | null;
};

export type Trial = {
  seed: number;
  passed: boolean;
  checks: Check[];
  final: string | null;
  turn_finals?: string[];
  stopped: string;
  error: string | null;
  llm_calls: number;
  input_tokens: number;
  output_tokens: number;
  cost: number;
  latency_ms: number;
  events: ToolEvent[];
};

export type CaseRec = {
  pass_rate: number;
  all_pass: boolean;
  avg_cost: number;
  avg_latency_ms: number;
  failures: string[];
  flaky?: boolean;
  ci?: [number, number];
  input: string | string[];
  expect: Record<string, unknown>;
  approver: string;
  tags: string[];
  trials: Trial[];
};

export type Run = {
  id: string;
  suite: string;
  label: string;
  created_at: number;
  trials_per_case: number;
  mean_pass_rate: number;
  reliable_cases: number;
  total_cost: number;
  demo?: boolean;
  model_kind?: "builtin" | "api" | "agent";
  agent_model?: string; // the model an external agent reported using
  run_config?: { provider?: string; model?: string; agent?: string; agent_model?: string; price_in?: number; price_out?: number; max_cost_asked?: number | null; max_cost_applied?: number | null };
  stopped_early?: "budget" | "cancelled" | null;
  planned_trials?: number;
  completed_trials?: number;
  flaky_cases?: number;
  pass_ci?: [number, number];
  cases: Record<string, CaseRec>;
};
