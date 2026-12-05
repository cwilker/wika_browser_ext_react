import { z } from 'zod';
export const DISCOVERY_FETCH_REQUEST = 'wika-wallet:discovery-fetch';
export const discoveryFetchSchema = z.discriminatedUnion('route', [
  z.object({ route: z.literal('config') }),
  z.object({route:z.literal('people'),q:z.string().min(1).max(120)}),
  z.object({route:z.literal('feed'),sort:z.enum(['top','new','hot']),period:z.enum(['day','week','month','year','all']).optional(),topic:z.string().regex(/^[1-6](,[1-6]){0,5}$/).nullable(),untagged:z.enum(['include','exclude']).optional(),content:z.enum(['all','hide-adult','adult-only']),cursor:z.string().max(8192)}),
  z.object({ route: z.literal('discussion'), page: z.string().min(1).max(254),target:z.string().regex(/^[1-9]\d{0,19}$/).optional(), after: z.string().regex(/^[\w-]+$/).max(2048).optional(), sort:z.enum(['oldest','newest','active','discussed']).optional(), period:z.enum(['day','week','month','year','all']).optional() }),
  z.object({ route: z.literal('upload'), body: z.string().max(32768), address: z.string().max(66), expiresAt: z.number().int().positive(), signature: z.string().regex(/^0x[0-9a-f]+$/).max(134) }),
]);
export type DiscoveryFetch = z.infer<typeof discoveryFetchSchema>;
export function discoveryRequest(input: DiscoveryFetch): { path: string; init: RequestInit } {
  const init: RequestInit = { credentials: 'omit', redirect: 'error' };
  if (input.route === 'config') return { path: '/api/wika-config', init };
  if (input.route === 'people') return {path:'/api/search?'+new URLSearchParams({kind:'people',q:input.q}),init};
  if (input.route === 'feed') return {path:'/api/feed?'+new URLSearchParams({sort:input.sort,...(input.period?{period:input.period}:{}),...(input.untagged?{untagged:input.untagged}:{}),content:input.content,cursor:input.cursor,...(input.topic?{topic:input.topic}:{})}),init};
  if (input.route === 'discussion') return { path: '/api/discussion?' + new URLSearchParams({ url: input.page,...(input.target?{target:input.target}:{}), ...(input.sort ? {sort:input.sort} : {}), ...(input.period ? {period:input.period} : {}), ...(input.after ? { after: input.after } : {}) }), init };
  return { path: '/api/comment-body', init: { ...init, method: 'POST', body: input.body,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Wika-Native-Upload': '1',
      'X-Wika-Wallet': input.address, 'X-Wika-Expires': String(input.expiresAt), 'X-Wika-Signature': input.signature } } };
}
