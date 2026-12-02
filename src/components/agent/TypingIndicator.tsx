import React from 'react';
import { cn } from '@/lib/utils';

export interface TypingIndicatorProps {
  label?: string;
  isReasoning?: boolean;
  className?: string;
}

/** Single assistant status row shared by chat generation modes. */
export const TypingIndicator = React.memo(function TypingIndicator({
  label = 'AI is typing...',
  isReasoning = false,
  className,
}: TypingIndicatorProps) {
  return (
    <div
      data-testid="chat-thinking-indicator"
      role="status"
      aria-live="polite"
      aria-label={label}
      className={cn('chat-thinking-row flex gap-4 max-w-3xl mx-auto px-4 sm:px-20 w-full', className)}
    >
      <div className="w-8 shrink-0" aria-hidden="true" />
      <div className="flex-1 min-w-0 flex items-center">
        <span
          className={cn(
            'chat-thinking-bubble inline-flex items-center gap-2.5',
            isReasoning && 'chat-thinking-bubble--reasoning'
          )}
        >
          <span className="chat-thinking-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">
            {label}
          </span>
        </span>
      </div>
    </div>
  );
});
