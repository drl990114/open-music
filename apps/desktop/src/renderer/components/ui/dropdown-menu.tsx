import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

export const DropdownMenu = DropdownMenuPrimitive.Root;
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;

export function DropdownMenuContent({ className, sideOffset = 6, ...props }: ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return <DropdownMenuPrimitive.Portal>
    <DropdownMenuPrimitive.Content
      data-slot="dropdown-menu-content"
      sideOffset={sideOffset}
      collisionPadding={10}
      className={cn(
        'z-[60] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-x-hidden overflow-y-auto overscroll-contain',
        'min-w-[min(12rem,var(--radix-dropdown-menu-content-available-width))] max-w-[min(24rem,var(--radix-dropdown-menu-content-available-width))]',
        'rounded-[var(--radius-control)] border border-[var(--divider)] bg-[var(--raised)] p-1 text-[var(--foreground)] shadow-[var(--panel-shadow)]',
        '[-webkit-app-region:no-drag]',
        className,
      )}
      {...props}
    />
  </DropdownMenuPrimitive.Portal>;
}

export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof DropdownMenuPrimitive.Item>) {
  return <DropdownMenuPrimitive.Item
    data-slot="dropdown-menu-item"
    className={cn(
      'flex min-h-9 cursor-default items-center gap-2 rounded-md px-3 py-2 text-[length:var(--om-type-label)] outline-none select-none [overflow-wrap:anywhere]',
      'focus:bg-[var(--om-hover)] data-[disabled]:pointer-events-none data-[disabled]:opacity-40 [&_svg]:size-4 [&_svg]:shrink-0',
      className,
    )}
    {...props}
  />;
}

export function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return <DropdownMenuPrimitive.Separator className={cn('my-1 h-px bg-[var(--divider)]', className)} {...props} />;
}
