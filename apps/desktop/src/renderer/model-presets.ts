import type { ProviderInput } from '../shared/contracts';
import { PROVIDER_PRESETS } from '../shared/provider-catalog';

// Small model shortcuts, not an account catalog or music-quality ranking.
// Official catalogs checked 2026-10-31:
// https://developers.openai.com/api/docs/models
// https://platform.claude.com/docs/en/about-claude/models/overview
// https://ai.google.dev/gemini-api/docs/models
export const MODEL_SUGGESTIONS: Record<ProviderInput['provider'], readonly string[]> = Object.fromEntries(
  PROVIDER_PRESETS.filter(preset => preset.id === preset.provider).map(preset => [preset.provider, preset.models]),
) as Record<ProviderInput['provider'], readonly string[]>;
