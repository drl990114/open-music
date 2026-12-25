import { X } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Button as BaseButton } from './components/ui/button';
import { Checkbox as BaseCheckbox } from './components/ui/checkbox';
import { Dialog as DialogRoot, DialogClose, DialogContent, DialogTitle, DialogDescription } from './components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select';

export function Button({ tone = 'secondary', ...props }: ComponentProps<typeof BaseButton> & { tone?: 'primary' | 'secondary' | 'ghost' | 'danger' }) {
  return <BaseButton variant={tone === 'primary' ? 'default' : tone === 'danger' ? 'destructive' : tone} {...props} />;
}

function dialogReturnTarget() {
  // Keyboard navigation can start within the embedded score's shadow root.
  const active = document.activeElement?.shadowRoot?.activeElement ?? document.activeElement;
  // Menu items disappear when their action opens a dialog. Radix labels each
  // menu with its trigger, which is the durable focus target for that action.
  const triggerId = active?.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  return (triggerId ? document.getElementById(triggerId) : null) ?? active;
}

interface DialogProps {
  title: string;
  description?: string;
  error?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  className?: string;
  bodyClassName?: string;
  scrollBody?: boolean;
  closeDisabled?: boolean;
  closeLabel?: string;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
}

export function Dialog({
  title, description, error, onClose, children, wide = false, className = '',
  bodyClassName = '', scrollBody = true, closeDisabled = false, closeLabel = 'Close / 关闭', onEscapeKeyDown, onOpenAutoFocus, onCloseAutoFocus,
}: DialogProps) {
  // These dialogs are conditionally mounted from several entry points, without
  // a single Radix Trigger. Return focus to the actual invoking control.
  const [{ target, page }] = useState(() => ({
    target: dialogReturnTarget(),
    page: document.querySelector<HTMLElement>('#main-content')?.dataset.navigationKey,
  }));
  return <DialogRoot open onOpenChange={open => { if (!open && !closeDisabled) onClose(); }}>
    <DialogContent className={`${wide ? 'om-dialog-wide' : ''} ${className}`} {...(!description ? { 'aria-describedby': undefined } : {})} onEscapeKeyDown={onEscapeKeyDown} onOpenAutoFocus={onOpenAutoFocus} onCloseAutoFocus={event => {
      onCloseAutoFocus?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      const main = document.querySelector<HTMLElement>('#main-content');
      if (page === main?.dataset.navigationKey && target instanceof HTMLElement && target.isConnected && !target.closest('[hidden], [inert]') && !target.matches(':disabled')) target.focus();
      else main?.focus();
    }}>
      <header className="om-dialog-heading" role="presentation">
        <div>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </div>
        <DialogClose asChild>
          <Button tone="ghost" size="icon" className="size-9 rounded-[var(--radius-control)]" aria-label={closeLabel} disabled={closeDisabled}><X size={18} /></Button>
        </DialogClose>
      </header>
      <div data-slot="dialog-body" className={`om-dialog-body ${scrollBody ? 'om-dialog-body-scroll' : ''} ${bodyClassName}`}>
        {error ? <p className="om-dialog-error om-error" role="alert">{error}</p> : null}
        {children}
      </div>
    </DialogContent>
  </DialogRoot>;
}

type SelectOption = { value: string; label: string; lang?: string; disabled?: boolean };
type SelectFieldProps = Pick<ComponentProps<typeof SelectTrigger>, 'id' | 'aria-label' | 'aria-labelledby' | 'aria-invalid' | 'aria-describedby' | 'className' | 'disabled'> & {
  value: string; onValueChange: (value: string) => void; options: SelectOption[]; placeholder?: string;
  onOpenChange?: (open: boolean) => void; footer?: ReactNode;
};

export function SelectField({ value, onValueChange, options, placeholder, onOpenChange, footer, ...props }: SelectFieldProps) {
  // Radix reserves the empty string for placeholders. Encode every option so
  // inherited profiles ('') remain selectable and cannot collide with IDs.
  const selected = options.find(option => option.value === value);
  return <Select value={selected ? `value:${value}` : ''} onValueChange={next => onValueChange(next.slice(6))} onOpenChange={onOpenChange} disabled={props.disabled}>
    <SelectTrigger title={selected?.label} {...props}><SelectValue placeholder={placeholder} /></SelectTrigger>
    <SelectContent>{options.map(option => <SelectItem key={option.value} value={`value:${option.value}`} lang={option.lang} disabled={option.disabled}>
      {option.lang ? <span lang={option.lang}>{option.label}</span> : option.label}
    </SelectItem>)}{footer}</SelectContent>
  </Select>;
}

export function Checkbox({ onCheckedChange, ...props }: Omit<ComponentProps<typeof BaseCheckbox>, 'onCheckedChange' | 'checked'> & { checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  return <BaseCheckbox {...props} onCheckedChange={checked => onCheckedChange(checked === true)} />;
}

export type Translate = (zh: string, en: string) => string;
