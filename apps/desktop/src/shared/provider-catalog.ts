import type { ProviderInput } from './contracts';

export interface ProviderPreset {
  id: string;
  label: string;
  labelZh?: string;
  provider: ProviderInput['provider'];
  baseURL?: string;
  baseURLAliases?: readonly string[];
  outputMode: ProviderInput['outputMode'];
  models: readonly string[];
  keyRequired: boolean;
  modelList?: { onOpen: boolean; keyRequired: boolean };
  docsURL: string;
}

// Checked against provider docs on 2026-10-31. Shortcuts are not account
// catalogs or music-quality rankings. Each profile still stores its protocol
// and endpoint; adding a brand does not require a new runtime or data migration.
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  { id: 'openai', label: 'OpenAI', provider: 'openai', outputMode: 'schema', keyRequired: true,
    models: ['gpt-6-luna', 'gpt-6.1-sol'], docsURL: 'https://developers.openai.com/api/docs/models' },
  { id: 'anthropic', label: 'Anthropic', provider: 'anthropic', outputMode: 'schema', keyRequired: true,
    models: ['claude-sonnet-5-5', 'claude-haiku-5-5'], docsURL: 'https://platform.claude.com/docs/en/about-claude/models/overview' },
  { id: 'google', label: 'Google Gemini', provider: 'google', outputMode: 'schema', keyRequired: true,
    models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite'], docsURL: 'https://ai.google.dev/gemini-api/docs/models' },
  { id: 'deepseek', label: 'DeepSeek', provider: 'openai-compatible', baseURL: 'https://api.deepseek.com', baseURLAliases: ['https://api.deepseek.com/v1'], outputMode: 'json', keyRequired: true,
    modelList: { onOpen: true, keyRequired: true },
    models: ['deepseek-flash', 'deepseek-v4-pro'], docsURL: 'https://api-docs.deepseek.com/' },
  { id: 'qwen', label: 'Qwen / Alibaba Cloud', labelZh: '通义千问 / 阿里云百炼', provider: 'openai-compatible', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', outputMode: 'schema', keyRequired: true,
    models: ['qwen3.8-flash', 'qwen3.7-plus'], docsURL: 'https://help.aliyun.com/zh/model-studio/qwen-structured-output' },
  { id: 'zhipu', label: 'Zhipu GLM', labelZh: '智谱 GLM', provider: 'openai-compatible', baseURL: 'https://open.bigmodel.cn/api/paas/v4', outputMode: 'json', keyRequired: true,
    models: ['glm-5.3-flash', 'glm-5.3'], docsURL: 'https://docs.bigmodel.cn/cn/guide/develop/openai/introduction' },
  { id: 'moonshot', label: 'Kimi / Moonshot', provider: 'openai-compatible', baseURL: 'https://api.moonshot.cn/v1', outputMode: 'schema', keyRequired: true,
    models: ['kimi-k3.1-pro', 'kimi-k3'], docsURL: 'https://platform.kimi.com/docs/guide/response_format' },
  { id: 'minimax', label: 'MiniMax', provider: 'openai-compatible', baseURL: 'https://api.minimax.cn/v1', outputMode: 'json', keyRequired: true,
    models: ['MiniMax-M3.1-Flash'], docsURL: 'https://platform.minimax.cn/docs/api-reference/text-openai-api' },
  { id: 'volcengine', label: 'Doubao / Volcengine Ark', labelZh: '豆包 / 火山方舟', provider: 'openai-compatible', baseURL: 'https://ark.cn-beijing.volces.com/api/v3', outputMode: 'json', keyRequired: true,
    models: ['doubao-seed-2-1-pro-260915', 'doubao-seed-2-1-lite-260915'], docsURL: 'https://console.volcengine.com/ark/region:cn-beijing/docs/model-list' },
  { id: 'siliconflow', label: 'SiliconFlow', labelZh: '硅基流动 SiliconFlow', provider: 'openai-compatible', baseURL: 'https://api.siliconflow.cn/v1', outputMode: 'json', keyRequired: true,
    models: ['deepseek-ai/DeepSeek-V4.1-Flash', 'deepseek-ai/DeepSeek-V4-Flash'], docsURL: 'https://docs.siliconflow.cn/docs/api/chat-completions-post' },
  { id: 'openrouter', label: 'OpenRouter', provider: 'openai-compatible', baseURL: 'https://openrouter.ai/api/v1', outputMode: 'schema', keyRequired: true,
    models: ['openai/gpt-6-luna', 'google/gemini-3.8-flash'], docsURL: 'https://openrouter.ai/docs/guides/features/structured-outputs' },
  { id: 'groq', label: 'Groq', provider: 'openai-compatible', baseURL: 'https://api.groq.com/openai/v1', outputMode: 'schema', keyRequired: true,
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'], docsURL: 'https://console.groq.com/docs/structured-outputs' },
  { id: 'together', label: 'Together AI', provider: 'openai-compatible', baseURL: 'https://api.together.ai/v1', outputMode: 'schema', keyRequired: true,
    models: ['Qwen/Qwen3.5-9B'], docsURL: 'https://docs.together.ai/docs/inference/chat/structured-outputs' },
  { id: 'xai', label: 'xAI / Grok', provider: 'openai-compatible', baseURL: 'https://api.x.ai/v1', outputMode: 'schema', keyRequired: true,
    models: ['grok-4.7'], docsURL: 'https://docs.x.ai/developers/model-capabilities/text/structured-outputs' },
  { id: 'mistral', label: 'Mistral AI', provider: 'openai-compatible', baseURL: 'https://api.mistral.ai/v1', outputMode: 'schema', keyRequired: true,
    models: ['ministral-8b-latest'], docsURL: 'https://docs.mistral.ai/studio/conversations/structured-output/custom' },
  { id: 'ollama', label: 'Ollama (local)', labelZh: 'Ollama（本地）', provider: 'openai-compatible', baseURL: 'http://localhost:11434/v1', outputMode: 'json', keyRequired: false,
    models: [], docsURL: 'https://docs.ollama.com/api/openai-compatibility' },
  { id: 'lmstudio', label: 'LM Studio (local)', labelZh: 'LM Studio（本地）', provider: 'openai-compatible', baseURL: 'http://localhost:1234/v1', outputMode: 'json', keyRequired: false,
    models: [], docsURL: 'https://lmstudio.ai/docs/developer/openai-compat' },
  { id: 'openai-compatible', label: 'OpenAI compatible', provider: 'openai-compatible', outputMode: 'json', keyRequired: false,
    models: [], docsURL: 'https://ai-sdk.dev/providers/openai-compatible-providers' },
];
