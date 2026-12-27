import type { ProtocolName } from '../types.js';
import type { ProviderModel } from '../store/types.js';

export interface YunHuiPublicGroup {
  id: string;
  name: string;
  category: 'openai' | 'image' | 'claude' | 'gemini' | 'cn';
  protocol: ProtocolName;
  defaultModel?: string;
  pricingNote?: string;
  models: ProviderModel[];
}

export const YUNHUI_DEFAULT_MODEL = 'gpt-6.3-astra';
export const YUNHUI_IMAGE_PRICING_NOTE = '1K $0.06 / 2K $0.075 / 4K $0.09';

export const YUNHUI_PUBLIC_GROUPS: YunHuiPublicGroup[] = [
  {
    id: 'openai-codex',
    name: 'OpenAI / Codex',
    category: 'openai',
    protocol: 'openai-responses',
    defaultModel: YUNHUI_DEFAULT_MODEL,
    models: [
      { id: 'gpt-6.3-astra' },
      { id: 'gpt-6.2-astra' },
      { id: 'gpt-6-astra' },
      { id: 'gpt-6.2-sol' },
      { id: 'codex-auto-review' },
    ],
  },
  {
    id: 'openai-image',
    name: '原生生图',
    category: 'image',
    protocol: 'openai-responses',
    pricingNote: YUNHUI_IMAGE_PRICING_NOTE,
    models: [
      { id: 'gpt-image-2.6-flare', displayName: `gpt-image-2.6-flare（${YUNHUI_IMAGE_PRICING_NOTE}）` },
      { id: 'gpt-image-2.6-sunburst', displayName: `gpt-image-2.6-sunburst（${YUNHUI_IMAGE_PRICING_NOTE}）` },
      { id: 'gpt-image-2.5', displayName: `gpt-image-2.5（${YUNHUI_IMAGE_PRICING_NOTE}）` },
      { id: 'gpt-image-2', displayName: `gpt-image-2（${YUNHUI_IMAGE_PRICING_NOTE}）` },
    ],
  },
  {
    id: 'claude-max',
    name: 'Claude Max',
    category: 'claude',
    protocol: 'anthropic',
    models: [
      { id: 'claude-opus-5-5' },
      { id: 'claude-opus-5' },
      { id: 'claude-sonnet-5-5' },
      { id: 'claude-sonnet-4-6' },
    ],
  },
  {
    id: 'gemini-4',
    name: 'Gemini 4',
    category: 'gemini',
    protocol: 'gemini',
    models: [
      { id: 'gemini-4-neon' },
      { id: 'gemini-4-hydrogen' },
      { id: 'gemini-3.8-flash' },
    ],
  },
  {
    id: 'cn-deepseek',
    name: '国产官转 · DeepSeek',
    category: 'cn',
    protocol: 'openai-chat',
    models: [
      { id: 'deepseek-chat' },
      { id: 'deepseek-reasoner' },
      { id: 'deepseek-v4.1-flash' },
    ],
  },
  {
    id: 'cn-kimi',
    name: '国产官转 · Kimi',
    category: 'cn',
    protocol: 'openai-chat',
    models: [
      { id: 'kimi-k3' },
    ],
  },
  {
    id: 'cn-glm-qwen',
    name: '国产官转 · GLM / Qwen',
    category: 'cn',
    protocol: 'openai-chat',
    models: [
      { id: 'glm-5.3' },
      { id: 'qwen3.8-max' },
    ],
  },
];

export const YUNHUI_PRESET_MODELS: ProviderModel[] = YUNHUI_PUBLIC_GROUPS.flatMap((group) =>
  group.models.map((model) => ({ ...model })),
);
