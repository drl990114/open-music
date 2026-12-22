import { Check, ChevronDown, LoaderCircle, RefreshCw, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ModelListInput, ModelListResult } from '../shared/contracts';
import { isLoopbackHost } from '../shared/provider-presets';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu';
import { Input } from './components/ui/input';
import { Button, type Translate } from './ui';

interface Props {
  target: ModelListInput;
  model: string;
  disabled: boolean;
  onSelect(id: string): void;
  t: Translate;
}

const pageSize = 50;

function ModelOptions({ models, model, disabled, onSelect, t }: Omit<Props, 'target'> & { models: string[] }) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const search = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const nextPage = useRef<HTMLDivElement>(null);
  const filter = query.trim().toLowerCase();
  const matches = filter ? models.filter(id => id.toLowerCase().includes(filter)) : models;

  // Resume at the first newly rendered item when expanding a long catalog.
  useEffect(() => { nextPage.current?.focus(); }, [limit]);

  return <>
    {models.length > 10 && <div className="om-model-filter">
      <div className="om-settings-search">
        <Search size={14} aria-hidden="true" />
        <Input ref={search} variant="inline" type="search" autoFocus autoComplete="off" spellCheck={false}
          aria-label={t('搜索模型 ID', 'Search model IDs')} placeholder={t('搜索模型 ID', 'Search model IDs')}
          value={query} onChange={event => { setQuery(event.target.value); setLimit(pageSize); }}
          onKeyDown={event => {
            // Let the input handle typing instead of triggering Radix menu typeahead.
            if (event.key === 'Escape' || event.key === 'Tab') return;
            event.stopPropagation();
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'ArrowDown') { event.preventDefault(); first.current?.focus(); }
            if (event.key === 'Enter') { event.preventDefault(); first.current?.click(); }
          }} />
        <span role="status">{matches.length}</span>
      </div>
    </div>}
    {!matches.length && <p className="om-provider-model-status">{t('没有匹配的模型。', 'No matching models.')}</p>}
    {matches.slice(0, limit).map((id, index) => <DropdownMenuItem key={id} textValue={id} disabled={disabled}
      ref={index === 0 ? first : index === limit - pageSize ? nextPage : undefined}
      onKeyDown={event => {
        if (!index && search.current && event.key === 'ArrowUp') { event.preventDefault(); search.current.focus(); }
      }}
      onSelect={() => onSelect(id)}>
      {id}{id === model && <Check className="ml-auto shrink-0" aria-label={t('当前模型', 'Current model')} />}
    </DropdownMenuItem>)}
    {matches.length > limit && <DropdownMenuItem disabled={disabled} onSelect={event => {
      event.preventDefault();
      setLimit(current => current + pageSize);
    }}><ChevronDown aria-hidden="true" />{t('显示更多模型', 'Show more models')}</DropdownMenuItem>}
  </>;
}

export function ProviderModelPicker({ target, model, disabled, onSelect, t }: Props) {
  const [result, setResult] = useState<ModelListResult | 'loading'>();
  const menu = useRef<HTMLDivElement>(null);
  const endpoint = new URL(target.baseURL);
  const local = isLoopbackHost(endpoint.hostname);
  // A closed menu can be reopened before the previous request has finished.
  const request = useRef(0);
  function close() {
    request.current++;
    setResult(undefined);
  }
  useEffect(close, [target.apiKey]);

  async function load() {
    const current = ++request.current;
    if (target.apiKey && /\s/u.test(target.apiKey)) {
      setResult({ error: 'auth' });
      return;
    }
    setResult('loading');
    try {
      const response = await window.openMusic.invoke('providers.listModels', target);
      if (request.current === current) setResult(response);
    } catch {
      if (request.current === current) setResult({ error: 'unavailable' });
    }
  }

  const models = result && result !== 'loading' && 'models' in result ? result.models : [];
  const messages = {
    auth: t('请检查 API Key 和模型列表访问权限，填写时去掉 Bearer 前缀和空格。', 'Check the API key and model list permissions. Omit the Bearer prefix and spaces.'),
    timeout: t('获取超时。请稍后重试或手动填写模型 ID。', 'Request timed out. Retry or enter a model ID manually.'),
    rateLimit: t('请求过于频繁。请稍后重试或手动填写模型 ID。', 'Rate limit reached. Try again later or enter a model ID manually.'),
    tooLarge: t('模型列表过大，请手动填写模型 ID。', 'The list is too large. Enter a model ID manually.'),
    unsupported: t('无法读取模型列表。请检查 API 地址或手动填写模型 ID。', 'Could not read the model list. Check the API address or enter a model ID manually.'),
    unavailable: local
      ? t('无法连接本机服务。请检查服务是否已启动以及端口是否正确。', 'Cannot reach the local service. Check that it is running on the configured port.')
      : t('无法获取模型。请检查网络和 API 地址。', 'Could not fetch models. Check your network and API address.'),
  };
  const status = !result || result === 'loading' ? t('正在获取模型…', 'Fetching models…')
    : 'error' in result ? messages[result.error]
      : t('服务未返回模型。可以手动填写模型 ID。', 'No models found. You can enter a model ID manually.');

  return <DropdownMenu modal={false} open={!!result} onOpenChange={open => open ? void load() : close()}>
    <DropdownMenuTrigger asChild>
      <Button tone="ghost" size="sm" className="om-provider-model-trigger" disabled={disabled}
        title={t(`从 ${endpoint.host} 获取模型`, `Fetch models from ${endpoint.host}`)}>
        {t('获取模型', 'Fetch models')}<ChevronDown size={13} aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent ref={menu} align="end" aria-label={t('服务商模型列表', 'Provider models')}
      onFocus={event => { if (!models.length && event.target === event.currentTarget) event.preventDefault(); }}>
      {models.length ? <ModelOptions models={models} model={model} disabled={disabled} onSelect={onSelect} t={t} /> : <>
        <p role="status" className="om-provider-model-status">
          {result === 'loading' && <LoaderCircle size={14} className="om-spin" aria-hidden="true" />}{status}
        </p>
        {result && result !== 'loading' && <DropdownMenuItem disabled={disabled} onSelect={event => {
          event.preventDefault();
          // Keep keyboard focus inside the menu when the retry item disappears.
          menu.current?.focus({ preventScroll: true });
          void load();
        }}>
          <RefreshCw aria-hidden="true" />{t('重试', 'Retry')}
        </DropdownMenuItem>}
      </>}
    </DropdownMenuContent>
  </DropdownMenu>;
}
