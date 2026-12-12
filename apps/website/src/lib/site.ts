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
      question: '不接模型能用吗？',
      answer: '可以试听、练习和导出内置曲谱。用 AI 写谱或改谱时，再到「设置 → 模型与密钥」连接本地或云端模型。',
    },
    {
      question: '怎么生成带人声的歌？',
      answer: '在「设置 → 歌曲生成」连接自备的 YuE2-Turbo 服务。打开作品，点「生成歌曲」，输入歌词和风格。',
    },
    {
      question: '作品保存在哪里？',
      answer: '曲谱、对话、历史版本和歌曲保存在本地。使用 AI 时，相关内容会发给你配置的服务。',
    },
    {
      question: '支持哪些文件格式？',
      answer: '可导入 Guitar Pro、OpenMusic JSON 和 YuE2 双声部 ABC。曲谱可导出 Guitar Pro、JSON、MIDI 或器乐 WAV，歌曲可另存为 FLAC。',
    },
    {
      question: '使用 AI 怎么收费？',
      answer: '云端按服务商定价收费。自部署的成本取决于设备或服务器。',
    },
  ],
  en: [
    {
      question: 'Do I need a model?',
      answer: 'You can play, practice and export the demo without one. For AI score editing, connect a local or cloud model in Settings → Models & keys.',
    },
    {
      question: 'How do I make a song with vocals?',
      answer: 'Connect your own YuE2-Turbo service in Settings → Song generation. In your project, choose Generate song and enter lyrics and a style.',
    },
    {
      question: 'Where are projects saved?',
      answer: 'Scores, chats, revisions and songs stay in your project folder. AI requests send relevant content to the service you choose.',
    },
    {
      question: 'Which formats are supported?',
      answer: 'Import Guitar Pro, OpenMusic JSON or two-voice YuE2 ABC. Export Guitar Pro, JSON, MIDI or instrumental WAV. Save songs as FLAC.',
    },
    {
      question: 'What does AI cost?',
      answer: 'Cloud providers set their rates. Self-hosting costs depend on your hardware or server.',
    },
  ],
} as const satisfies Record<SiteLocale, readonly { question: string; answer: string }[]>;
