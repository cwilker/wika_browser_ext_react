import { exploreSelectionSchema, type ExploreSelection } from '@wika/shared/explore';
export { shufflePages } from '@wika/shared/explore';
import { z } from 'zod';
import {validatePreferences,type FeedPreferences} from './feed-preferences';

export const STUMBLE_MESSAGE = 'wika-wallet:stumble';
export const stumbleStartSchema = z.object({
  genesisHash: z.string().regex(/^0x[0-9a-f]{64}$/),
  pages: z.array(z.object({ url: z.string().min(1).max(254), title: z.string().max(300).nullable().optional() })).min(1).max(200),
  sort: z.enum(['top','new','hot']), period:z.enum(['day','week','month','year','all']).optional(), topic: z.string().regex(/^[1-6](,[1-6]){0,5}$/).nullable().optional(),
  untagged: z.enum(['include','exclude']).optional(),
  content: z.enum(['all','hide-adult','adult-only']), cursor: z.string().max(8192).nullable().optional(),
  selection: exploreSelectionSchema.optional(),
  gesture: z.literal(true),
});
export const openExploreSchema = z.object({
  genesisHash:z.string().regex(/^0x[0-9a-f]{64}$/),
  pages:z.array(z.object({url:z.string().min(1).max(254),title:z.string().max(300).optional()})).min(1).max(200),
  position:z.number().int().min(0).max(199).optional(),
  gesture:z.literal(true),
}).refine(value=>(value.position??0)<value.pages.length,'Invalid starting position');
export type OpenExplore = z.infer<typeof openExploreSchema>;
export type StumbleStart = z.infer<typeof stumbleStartSchema>;
export const stumbleOffsetSchema = z.object({x:z.number().min(0).max(1),y:z.number().min(0).max(1)});
export type StumbleOffset = z.infer<typeof stumbleOffsetSchema>;
export const stumbleActionSchema = z.object({
  kind: z.literal(STUMBLE_MESSAGE),
  action: z.enum(['get','peek','article','wallet','previous','next','collapse','expand','stop','save','like','comments','discovery','move','settings','saveSettings']),
  price: z.string().regex(/^\d{1,39}$/).optional(),
  scope: z.string().max(256).optional(),
  offset: stumbleOffsetSchema.optional(),
  preferences:z.custom<FeedPreferences>(value=>Boolean(validatePreferences(value))).optional(),
});
export type StumbleAction = z.infer<typeof stumbleActionSchema>['action'];
export type StumbleSession = ExploreSelection & {
  sourceKind?: 'discovery' | 'playlist' | 'browsing';
  id: string; sourceTabId: number; sourceUrl: string; genesisHash: string;
  offset?: StumbleOffset;
  collapsed: boolean; expiresAt: number;
};
export type StumbleState = {
  queued?: boolean;
  awayFromArticle?: boolean;
  sourceLabel?: string;
  configurable?: boolean;
  initializing?: boolean;
  offset?: StumbleOffset;
  collapsed: boolean; position: number; total: number; hasMore: boolean;
  wallet: 'setup' | 'locked' | 'network' | 'ready' | 'unavailable';
  saved?: boolean;
  liked: boolean; pending: boolean; unknown: boolean; review: boolean;
  scope?: string; price?: string; decimals?: number; symbol?: string;
  supported: boolean;
  actionStatus?: import("@wika/shared/optimistic").ActionState;
};
export type StumbleResponse = { preferences?:FeedPreferences; state?: StumbleState | null; opened?: boolean; submitted?: boolean; message?: string };
export const stumbleKey = (tabId: number) => `stumble:${tabId}` as const;
export const commentPopupKey = (tabId: number) => `commentPopup:${tabId}` as const;
