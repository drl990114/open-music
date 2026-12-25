import { Check, ChevronDown, LoaderCircle, RefreshCw, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ModelListInput, ModelListResult } from '../shared/contracts';
import { isLoopbackHost, type ProviderPreset } from '../shared/provider-presets';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './components/ui/dropdown-menu';
import { Input } from './components/ui/input';
import { Button, SelectField, type Translate } from './ui';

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

function useProviderModelList(target: ModelListInput | undefined, t: Translate) {
  const [result, setResult] = useState<ModelListResult | 'loading'>();
  const local = target && isLoopbackHost(new URL(target.baseURL).hostname);
  // A closed menu can be reopened before the previous request has finished.
  const request = useRef(0);
  function close() {
    request.current++;
    setResult(undefined);
  }
  useEffect(close, [target?.id, target?.provider, target?.baseURL, target?.apiKey]);

  async function load() {
    if (!target) return;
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
  const status = !result || models.length ? undefined
    : result === 'loading' ? t('正在获取模型…', 'Fetching models…')
      : 'error' in result ? messages[result.error]
        : t('服务未返回模型。可以手动填写模型 ID。', 'No models found. You can enter a model ID manually.');
  return { models, status, loading: result === 'loading', open: !!result, load, onOpenChange: (open: boolean) => open ? void load() : close() };
}

type ModelSelectProps = Omit<Props, 'target'> & {
  target?: ModelListInput;
  preset: ProviderPreset;
  custom: boolean;
  onCustom(): void;
  'aria-invalid': boolean;
  'aria-describedby'?: string;
};

export function ProviderModelSelect({ target, preset, model, custom, onSelect, onCustom, t, ...props }: ModelSelectProps) {
  const { models, status, loading, open, onOpenChange } = useProviderModelList(target, t);
  const footer = useRef<HTMLParagraphElement>(null);
  // Radix can lose focus when a fresh catalog removes the focused preset.
  useEffect(() => {
    if (!models.length) return;
    const frame = requestAnimationFrame(() => {
      const list = footer.current?.closest('[role="listbox"]');
      if (!list || list.querySelector('[role="option"]:focus')) return;
      const selected = list.querySelector<HTMLElement>('[role="option"][data-state="checked"]');
      (selected ?? list.querySelector<HTMLElement>('[role="option"]'))?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [models]);
  // Keep an existing ID visible without presenting it as part of a fresh provider response.
  const ids = models.length ? models.slice(0, pageSize) : preset.models;
  const options = ids.map(label => ({ value: `id:${label}`, label }));
  if (!open && !custom && model && !ids.includes(model)) options.unshift({ value: `id:${model}`, label: model });
  options.push({ value: 'custom', label: t('自定义模型…', 'Custom model…') });
  const source = models.length > pageSize
    ? t('点击「获取模型」搜索全部模型。', 'Use Fetch models to search the full list.')
    : t(`来自 ${preset.label}`, `From ${preset.label}`);
  return <SelectField {...props} id="settings-model" aria-label={t('模型', 'Model')}
    value={custom ? 'custom' : `id:${model}`} placeholder={model || t('选择模型…', 'Choose a model…')}
    options={options} onValueChange={value => value === 'custom' ? onCustom() : onSelect(value.slice(3))}
    onOpenChange={target ? onOpenChange : undefined}
    footer={open && <p ref={footer} className="om-provider-model-status" role="status">
      {loading && <LoaderCircle size={14} className="om-spin" aria-hidden="true" />}
      {models.length ? source : loading ? status : `${status} ${t('当前显示预设模型。', 'Showing preset models.')}`}
    </p>} />;
}

export function ProviderModelPicker({ target, model, disabled, onSelect, t }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const endpoint = new URL(target.baseURL);
  const { models, status, loading, open, load, onOpenChange } = useProviderModelList(target, t);
  return <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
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
          {loading && <LoaderCircle size={14} className="om-spin" aria-hidden="true" />}{status}
        </p>
        {open && !loading && <DropdownMenuItem disabled={disabled} onSelect={event => {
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
