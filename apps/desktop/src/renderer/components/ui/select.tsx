import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;

export function SelectTrigger({ className, children, ...props }: ComponentProps<typeof SelectPrimitive.Trigger>) {
  return <SelectPrimitive.Trigger
    data-slot="select-trigger"
    type="button"
    className={cn(
      'om-select-trigger inline-flex min-h-[38px] w-full min-w-0 items-center justify-between gap-2 px-2.5 py-2',
      'rounded-[var(--radius-control)] border border-[var(--control-border)] bg-[var(--raised)]',
      'text-left text-[length:var(--om-type-body)] text-[var(--foreground)] transition-colors hover:bg-[var(--om-hover)]',
      'aria-invalid:border-[var(--danger)] disabled:cursor-not-allowed disabled:opacity-50',
      '[&>span]:min-w-0 [&>span]:truncate [-webkit-app-region:no-drag]',
      className,
    )}
    {...props}
  >
    {children}
    <SelectPrimitive.Icon asChild><ChevronDown className="size-3.5 shrink-0 text-[var(--muted)]" /></SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>;
}

export function SelectContent({ className, children, ...props }: ComponentProps<typeof SelectPrimitive.Content>) {
  return <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      data-slot="select-content"
      position="popper"
      sideOffset={5}
      collisionPadding={10}
      className={cn(
        'om-select-content relative z-[60] max-h-[min(320px,var(--radix-select-content-available-height))] overflow-hidden',
        'min-w-[min(var(--radix-select-trigger-width),var(--radix-select-content-available-width))] max-w-[var(--radix-select-content-available-width)]',
        'rounded-[var(--radius-control)] border border-[var(--divider)] bg-[var(--raised)] text-[var(--foreground)] shadow-[var(--panel-shadow)]',
        '[-webkit-app-region:no-drag]',
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ScrollUpButton className="flex h-6 shrink-0 items-center justify-center text-[var(--muted)]"><ChevronUp className="size-4" /></SelectPrimitive.ScrollUpButton>
      <SelectPrimitive.Viewport className="min-w-0 overscroll-contain p-1">{children}</SelectPrimitive.Viewport>
      <SelectPrimitive.ScrollDownButton className="flex h-6 shrink-0 items-center justify-center text-[var(--muted)]"><ChevronDown className="size-4" /></SelectPrimitive.ScrollDownButton>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>;
}

export function SelectItem({ className, children, ...props }: ComponentProps<typeof SelectPrimitive.Item>) {
  return <SelectPrimitive.Item
    data-slot="select-item"
    className={cn(
      'relative flex min-h-8 cursor-default items-center rounded-md py-2 pr-8 pl-3 text-[length:var(--om-type-label)] outline-none select-none',
      'data-[highlighted]:bg-[var(--om-hover)] data-[disabled]:pointer-events-none data-[disabled]:opacity-40',
      className,
    )}
    {...props}
  >
    <SelectPrimitive.ItemText className="min-w-0 [overflow-wrap:anywhere]">{children}</SelectPrimitive.ItemText>
    <span className="absolute right-2 flex size-4 items-center justify-center">
      <SelectPrimitive.ItemIndicator><Check className="size-3.5" /></SelectPrimitive.ItemIndicator>
    </span>
  </SelectPrimitive.Item>;
}
