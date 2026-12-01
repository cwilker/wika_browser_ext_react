import {expect,it,vi,afterEach} from 'vitest';
import {captureQuote,quoteText,quoteBytes,normalizeQuote,locateQuote,quoteHash} from '@/shared/comment-quote';
import {encodeCommentContent,decodeCommentContent} from '@/shared/comment-content';
const page='https://example.com/article';
it('clips Unicode quotes within the byte limit while retaining the actual ending and full-span fingerprint',async()=>{
  const selected='🌐 Evidence and context. '.repeat(100)+'the real ending';
  const quote=await captureQuote(selected,page);
  expect(quote.clipped).toBe(true);expect(quote.suffix).toBe('real ending');
  expect(quoteText(quote).isWellFormed()).toBe(true);expect(quoteBytes(quoteText(quote))).toBeLessThanOrEqual(1000);
  expect(await locateQuote('Before '+normalizeQuote(selected)+' After',quote)).toMatchObject({status:'unique',start:7});
  const middle=Math.floor(selected.length/2);
  const changed=selected.slice(0,middle)+'altered omitted evidence'+selected.slice(middle+24);
  expect(await locateQuote(normalizeQuote(changed),quote)).toEqual({status:'missing'});
});
it('never chooses the first repeated passage, even when its prefix is unique after clipping',async()=>{
  const quote=await captureQuote('A repeated claim.',page);
  expect(await locateQuote('A repeated claim. Another. A repeated claim.',quote)).toEqual({status:'ambiguous'});
  expect(await locateQuote('A different claim.',quote)).toEqual({status:'missing'});
});
it('keeps v1 bytes unchanged, binds every quote field in v2 and enforces the combined budget',async()=>{
  const quote=await captureQuote('Selected source text.',page);
  const v1=encodeCommentContent('Response','critique');
  expect(v1).toBe('WIKA-COMMENT/1\n{"version":1,"text":"Response","type":"critique"}');
  const v2=encodeCommentContent('Response','critique',quote);
  expect(decodeCommentContent(v2)).toEqual({text:'Response',type:'critique',quote});
  expect(()=>decodeCommentContent(v2.replace('"version":2','"version":1'))).toThrow();
  expect(()=>encodeCommentContent('x'.repeat(4096),'question',quote)).toThrow();
  expect(()=>encodeCommentContent('Response',null,{...quote,prefix:'x'.repeat(1001)})).toThrow();
  expect(decodeCommentContent('Legacy response')).toEqual({text:'Legacy response',type:null});
});
it('handles long unbroken selections, empty text and source ellipses without invalid Unicode',async()=>{
  const quote=await captureQuote('🦋'.repeat(1000),page);
  expect(quoteBytes(quoteText(quote))).toBeLessThanOrEqual(1000);
  expect(quoteText(quote).isWellFormed()).toBe(true);
  await expect(captureQuote('   ',page)).rejects.toThrow();
  const dots=await captureQuote('Source ... has actual dots.',page);
  expect(dots.clipped).toBe(false);expect(quoteText(dots)).toBe('Source ... has actual dots.');
});

afterEach(()=>vi.unstubAllGlobals());
it('hashes in HTTP content scripts without the secure-context Web Crypto API',async()=>{
  vi.stubGlobal('crypto',{subtle:undefined});
  expect(await quoteHash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  expect((await captureQuote('An ordinary HTTP passage.',page)).prefix).toBe('An ordinary HTTP passage.');
});
it('matches the exact v2 wire fixture used by Discovery',async()=>{
  const {readFile}=await import('node:fs/promises');
  const fixture=JSON.parse(await readFile(new URL('../../../../wika_discovery/shared/quote-fixture.json',import.meta.url),'utf8'));
  expect(encodeCommentContent(fixture.text,fixture.type,fixture.quote)).toBe(fixture.body);
  expect(decodeCommentContent(fixture.body)).toEqual({text:fixture.text,type:fixture.type,quote:fixture.quote});
});
