/**
 * Which model answers `pnpm eval`. The default is ALWAYS the mock, even when ANTHROPIC_API_KEY is configured:
 * a real run sends labelled documents to a paid endpoint, so it needs an explicit flag AND a reference to the
 * separate data/spend authorization. Nothing here calls a model; `pnpm eval` builds the paid client only for 'real'.
 */
export type EvalModeDecision =
  { mode: 'mock'; note: string } | { mode: 'real'; apiKey: string; authorization: string };

export function resolveEvalMode(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  configuredKey: string | undefined,
): EvalModeDecision {
  const asked = argv.includes('--real');
  if (!asked) {
    return {
      mode: 'mock',
      note: configuredKey
        ? 'an API key is configured but ignored: a real run needs --real and EVAL_REAL_AUTHORIZATION'
        : 'no real run requested',
    };
  }
  const authorization = (env.EVAL_REAL_AUTHORIZATION ?? '').trim();
  if (authorization === '') {
    throw new Error(
      '--real needs EVAL_REAL_AUTHORIZATION (the reference of the owner approval for the data and spend); nothing was called',
    );
  }
  if (!configuredKey) throw new Error('--real needs ANTHROPIC_API_KEY; nothing was called');
  return { mode: 'real', apiKey: configuredKey, authorization };
}
