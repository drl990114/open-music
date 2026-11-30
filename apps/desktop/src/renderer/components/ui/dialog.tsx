import * as DialogPrimitive from '@radix-ui/react-dialog';
import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;

export function DialogContent({ children, className, ...props }: ComponentProps<typeof DialogPrimitive.Content>) {
  return <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="om-dialog-overlay fixed inset-0 z-50 bg-[var(--backdrop)] backdrop-blur-[3px] [-webkit-app-region:no-drag]" />
    <DialogPrimitive.Content data-slot="dialog-content" className={cn('om-dialog fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 outline-none [-webkit-app-region:no-drag]', className)} {...props}>{children}</DialogPrimitive.Content>
  </DialogPrimitive.Portal>;
}
