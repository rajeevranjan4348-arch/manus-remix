import { useEffect } from 'react';
import { emitRobotLifecycleEvent } from '@/lib/robotStateMachine';

/**
 * Bridges global DOM generation/work-mode custom events into the canonical
 * Deku AI robot lifecycle state machine.
 */
export function useRobotEventBridge(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleAgentGenerating = (event: Event) => {
      const detail = (event as CustomEvent<{ isGenerating?: boolean; text?: string }>)?.detail;
      if (!detail) return;
      if (detail.isGenerating) {
        emitRobotLifecycleEvent({
          type: 'GENERATING_STARTED',
          detail: typeof detail.text === 'string' ? detail.text : undefined,
        });
      }
    };

    const handleOffline = () => emitRobotLifecycleEvent({ type: 'NETWORK_OFFLINE' });
    const handleOnline = () => emitRobotLifecycleEvent({ type: 'NETWORK_ONLINE' });

    window.addEventListener('manus_agent_generating', handleAgentGenerating);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('manus_agent_generating', handleAgentGenerating);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);
}
