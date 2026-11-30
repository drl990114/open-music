import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

export function Input({ className, variant = 'default', ...props }: ComponentProps<'input'> & { variant?: 'default' | 'inline' }) {
  return <input data-slot="input" data-variant={variant} className={cn('om-text-control', variant === 'default' && 'ui-input', className)} {...props} />;
}
