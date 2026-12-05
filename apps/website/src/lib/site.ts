import type { SiteLocale } from './locale';

export const githubRepositoryUrl = 'https://github.com/drl990114/open-music';
export const officialReleaseUrl = `${githubRepositoryUrl}/releases/latest`;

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
    download: publicHttpsUrl(env.WEBSITE_DOWNLOAD_URL) ?? officialReleaseUrl,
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
      question: '没接模型，能先试用吗？',
      answer: '可以直接打开、试听和导出内置示范曲。写谱或改谱时，在「设置 → 模型与密钥」连接 Ollama、LM Studio 中已加载的本地模型，或接入云端模型。',
    },
    {
      question: '怎么生成带人声的歌曲？',
      answer: '在「设置 → 歌曲生成」连接自备的 YuE2-Turbo 服务，然后在作品中选择「生成歌曲」，输入歌词和风格。生成后可以试听、设为项目主音频或另存为 FLAC。',
    },
    {
      question: '作品保存在哪里？',
      answer: '曲谱、对话、历史版本和已保存的歌曲都在项目目录里。使用 AI 写谱、改谱或生成歌曲时，相关内容会发送到你配置的模型或歌曲生成服务。',
    },
    {
      question: '支持哪些文件格式？',
      answer: '可以导入 Guitar Pro、OpenMusic JSON 和 YuE2 双声部 ABC 曲谱。曲谱可导出为 Guitar Pro、JSON、MIDI 或器乐 WAV。生成的人声歌曲可另存为 FLAC。',
    },
    {
      question: '使用 AI 怎么收费？',
      answer: '云端模型按服务商的规则收费。使用自己部署的模型或歌曲生成服务时，运行成本取决于你的设备或服务器。',
    },
  ],
  en: [
    {
      question: 'Can I try it without a model?',
      answer: 'Open, play, or export the built-in demo right away. To write or revise scores, connect a local model from Ollama or LM Studio, or a cloud model, in Settings → Models & keys.',
    },
    {
      question: 'How do I make a song with vocals?',
      answer: 'Connect your own YuE2-Turbo service under Settings → Song generation. In a project, choose Generate song and enter lyrics and a style. You can listen to the result, set it as the main project audio, or save it as FLAC.',
    },
    {
      question: 'Where are projects saved?',
      answer: 'Your project folder holds your scores, conversations, revisions, and saved songs. When you ask AI to write or revise a score or generate a song, the relevant content goes to the model or song service you configured.',
    },
    {
      question: 'Which file formats can I use?',
      answer: 'Import Guitar Pro, OpenMusic JSON, or two-voice YuE2 ABC scores. Export scores as Guitar Pro, JSON, MIDI, or instrumental WAV. Songs generated with vocals can also be saved as FLAC.',
    },
    {
      question: 'What does using AI cost?',
      answer: 'Hosted model providers set their own rates. If you run your own model or song service, your costs depend on the hardware or server you use.',
    },
  ],
} as const satisfies Record<SiteLocale, readonly { question: string; answer: string }[]>;
