import { Slot } from '@radix-ui/react-slot';
import type { ComponentProps } from 'react';

import { cn } from './utils';

type ButtonProps = ComponentProps<'button'> & { asChild?: boolean };

export function Button({ asChild, className, ...props }: ButtonProps) {
  const Component = asChild ? Slot : 'button';
  return <Component className={cn('button', className)} {...props} />;
}
