import {expect,it}from'vitest';
import{shufflePages,stumbleStartSchema}from'@/shared/stumble';
it('shuffles a copy without dropping or repeating pages',()=>{
 const source=['a','b','c','d'],result=shufflePages(source,()=>0);
 expect(result).not.toEqual(source);expect(source).toEqual(['a','b','c','d']);expect([...result].sort()).toEqual(source);
});
it('bounds queues and requires a trusted click marker',()=>{
 const input={genesisHash:'0x'+'ab'.repeat(32),pages:[{url:'https://example.com/'}],sort:'top',content:'all',gesture:true};
 expect(stumbleStartSchema.safeParse(input).success).toBe(true);
 expect(stumbleStartSchema.safeParse({...input,topic:'1,6',untagged:'exclude'}).success).toBe(true);
 expect(stumbleStartSchema.safeParse({...input,topic:'1,7'}).success).toBe(false);
 expect(stumbleStartSchema.safeParse({...input,untagged:'anything'}).success).toBe(false);
 expect(stumbleStartSchema.safeParse({...input,gesture:false}).success).toBe(false);
 expect(stumbleStartSchema.safeParse({...input,pages:Array(201).fill(input.pages[0])}).success).toBe(false);
});
