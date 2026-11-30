import type { SiteLocale } from './locale';

export type WebsiteLinkEnvironment = {
  WEBSITE_DOWNLOAD_URL?: string;
  WEBSITE_SOURCE_URL?: string;
  WEBSITE_GUIDE_URL?: string;
  WEBSITE_FEEDBACK_URL?: string;
};

function publicHttpsUrl(value: string | undefined): string | null {
  const candidate = value?.trim();
  if (!candidate || !/^https:\/\//i.test(candidate)) return null;

  try {
    const url = new URL(candidate);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    // Public destinations must use DNS names, never local hosts or IP literals.
    if (url.protocol !== 'https:' || url.username || url.password
      || !hostname.includes('.') || hostname.startsWith('[')
      || /^\d+(\.\d+){3}$/.test(hostname)
      || /(^|\.)(localhost|local|localdomain|internal)$/.test(hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function getWebsiteLinks(env: WebsiteLinkEnvironment) {
  return {
    download: publicHttpsUrl(env.WEBSITE_DOWNLOAD_URL),
    source: publicHttpsUrl(env.WEBSITE_SOURCE_URL),
    guide: publicHttpsUrl(env.WEBSITE_GUIDE_URL),
    feedback: publicHttpsUrl(env.WEBSITE_FEEDBACK_URL),
  } as const;
}

export const siteLinks = getWebsiteLinks({
  WEBSITE_DOWNLOAD_URL: process.env.WEBSITE_DOWNLOAD_URL,
  WEBSITE_SOURCE_URL: process.env.WEBSITE_SOURCE_URL,
  WEBSITE_GUIDE_URL: process.env.WEBSITE_GUIDE_URL,
  WEBSITE_FEEDBACK_URL: process.env.WEBSITE_FEEDBACK_URL,
});

export const faqs = {
  'zh-CN': [
    {
      question: '一定要先配置模型吗？',
      answer: '打开、试听和导出内置示范曲无需配置模型。使用 AI 写谱或改谱时，先在 Ollama 或 LM Studio 加载模型，再到「设置 → 模型与密钥」连接。也可以在同一处配置云端模型。',
    },
    {
      question: '怎么生成带人声的歌曲？',
      answer: '在「设置 → 歌曲生成」连接自备的 YuE2-Turbo 服务，然后在作品中选择「生成歌曲」，输入歌词和风格。生成后可以试听、设为项目主音频或另存为 FLAC。',
    },
    {
      question: '我的作品保存在哪里？',
      answer: '曲谱、对话、历史版本和已保存的歌曲都在项目目录里。使用 AI 写谱、改谱或生成歌曲时，相关内容会发送到你配置的模型或歌曲生成服务。',
    },
    {
      question: '支持哪些文件格式？',
      answer: '可以导入 JSON 和 Guitar Pro 曲谱，并导出 JSON、Guitar Pro、MIDI 或器乐 WAV。生成的歌曲可在「生成歌曲」中另存为 FLAC。',
    },
    {
      question: '使用 AI 功能会产生费用吗？',
      answer: '云端模型按服务商的规则收费。使用自己部署的模型或歌曲生成服务时，运行成本取决于你的设备或服务器。',
    },
  ],
  en: [
    {
      question: 'Do I need to set up a model first?',
      answer: 'You can open, play, and export the built-in demo without setting up a model. To write or revise a score with AI, load a model in Ollama or LM Studio and connect it under Settings → Models & keys. You can configure a hosted model there as well.',
    },
    {
      question: 'How do I generate a song with vocals?',
      answer: 'Connect your own YuE2-Turbo service under Settings → Song generation. In a project, choose Generate song and enter lyrics and a style. You can listen to the result, set it as the main project audio, or save it as FLAC.',
    },
    {
      question: 'Where are my projects saved?',
      answer: 'Your project folder holds your scores, conversations, revisions, and saved songs. When you ask AI to write or revise a score or generate a song, the relevant content goes to the model or song service you configured.',
    },
    {
      question: 'Which file formats can I use?',
      answer: 'Import JSON or Guitar Pro scores and export JSON, Guitar Pro, MIDI, or instrumental WAV. To save a generated song as FLAC, open Generate song.',
    },
    {
      question: 'Does using AI cost money?',
      answer: 'Hosted model providers set their own rates. If you run your own model or song service, your costs depend on the hardware or server you use.',
    },
  ],
} as const satisfies Record<SiteLocale, readonly { question: string; answer: string }[]>;
