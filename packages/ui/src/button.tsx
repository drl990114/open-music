'use client';

import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from './utils';

const buttonVariants = cva(
  'om-button ui-button inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-transparent px-3 py-2 text-xs font-semibold select-none transition-colors before:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [-webkit-app-region:no-drag]',
  {
    variants: {
      variant: {
        default: 'bg-[var(--om-brand)] text-[var(--om-brand-ink)] hover:bg-[var(--om-brand-hover)]',
        secondary: 'bg-[var(--surface-inset)] text-[var(--foreground)] hover:bg-[var(--om-hover)]',
        ghost: 'bg-transparent text-[var(--muted)] hover:bg-[var(--om-hover)] hover:text-[var(--foreground)]',
        destructive: 'bg-[var(--danger-soft)] text-[var(--danger)] hover:bg-[var(--om-hover)]',
      },
      size: {
        default: '',
        sm: 'min-h-8 gap-1.5 px-2.5 py-1.5',
        icon: 'size-8 min-h-8 p-0',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'default' },
  },
);

export function Button({ className, variant, size = 'default', asChild = false, type = 'button', ...props }: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : 'button';
  return <Component data-slot="button" data-variant={variant ?? 'secondary'} data-size={size} type={type} className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}
