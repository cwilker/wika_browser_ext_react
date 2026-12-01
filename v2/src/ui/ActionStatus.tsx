import { actionColor, actionLabel, type ActionState } from '@wika/shared/optimistic';
export function ActionStatus({state}: {state:ActionState}) {
  return <span role="status" className="inline-flex items-center gap-1.5 text-xs" style={{color:actionColor(state)}}><span aria-hidden="true" className={`h-2 w-2 rounded-full ${state === 'pending' || state === 'unknown' ? 'motion-safe:animate-pulse' : ''}`} style={{backgroundColor:actionColor(state)}}/>{actionLabel(state)}</span>;
}
