import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

export function Textarea({ className, variant = 'default', ...props }: ComponentProps<'textarea'> & { variant?: 'default' | 'inline' }) {
  return <textarea data-slot="textarea" data-variant={variant} className={cn('om-text-control', variant === 'default' && 'ui-input', className)} {...props} />;
}
